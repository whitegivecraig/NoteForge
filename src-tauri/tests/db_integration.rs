use noteforge_lib::db::{
    deadlines, documents, flashcards, history, migrations, recycle, repo, selftest, sync, sync_v2,
    transfer, Database,
};
use noteforge_lib::error::{AppError, AppResult};
use noteforge_lib::models::{
    CreateCourseInput, CreateDeadlineInput, CreateDocumentInput, CreateFlashcardInput,
    CreateNoteInput, ImportTextFile, UpdateCourseInput, UpdateDeadlineInput, UpdateNoteInput,
};
use uuid::Uuid;

const EXPECTED_TABLES: &[&str] = &[
    "courses",
    "documents",
    "document_relations",
    "excerpts",
    "annotations",
    "notes",
    "note_links",
    "flashcards",
    "card_review_logs",
    "workspace_layouts",
    "ai_providers",
    "ai_conversations",
    "ai_messages",
    "app_settings",
    "notes_fts",
    "note_revisions",
    "sync_changes",
    "sync_conflicts",
    "sync_peer_cursors",
    "sync_attachments",
    "sync_peer_bases",
    "deadlines",
    "reading_articles",
    "reading_translations",
    "study_goals",
    "sync_kv",
];

fn course_input(name: &str) -> CreateCourseInput {
    CreateCourseInput {
        name: name.to_string(),
        semester: "2026 秋".into(),
        color: Some("#3d5d82".into()),
        status: Some("active".into()),
        exam_date: None,
    }
}

fn note_input(course_id: &str, title: &str, content: &str) -> CreateNoteInput {
    CreateNoteInput {
        course_id: course_id.to_string(),
        title: title.to_string(),
        content_md: content.to_string(),
        note_type: Some("note".into()),
        tags: Some(vec!["测试".into()]),
        document_id: None,
        parent_id: None,
    }
}

#[test]
fn migrations_create_complete_schema() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        assert_eq!(migrations::current_version(conn)?, migrations::MIGRATIONS.len() as i64);
        assert_eq!(migrations::applied_versions(conn)?.len(), migrations::MIGRATIONS.len());

        let mut stmt = conn.prepare(
            "SELECT name FROM sqlite_master
              WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )?;
        let tables: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<_>>()?;
        for expected in EXPECTED_TABLES {
            assert!(
                tables.iter().any(|name| name == expected),
                "missing table {expected}; got {tables:?}"
            );
        }
        // FTS5 shadow tables must exist as proof the virtual table was created.
        assert!(tables.iter().any(|name| name == "notes_fts_data"));

        let mut trigger_stmt =
            conn.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")?;
        let triggers: Vec<String> = trigger_stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<_>>()?;
        for expected in ["notes_fts_ai", "notes_fts_ad", "notes_fts_au"] {
            assert!(triggers.iter().any(|name| name == expected), "missing trigger {expected}");
        }

        let foreign_keys: i64 = conn.query_row("PRAGMA foreign_keys", [], |row| row.get(0))?;
        let fts5: i64 = conn.query_row(
            "SELECT sqlite_compileoption_used('ENABLE_FTS5')",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(foreign_keys, 1, "foreign_keys must be ON");
        assert_eq!(fts5, 1, "bundled SQLite must provide FTS5");
        Ok(())
    })
    .unwrap();
}

#[test]
fn migrations_are_idempotent() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        migrations::run(conn)?;
        migrations::run(conn)?;
        assert_eq!(migrations::current_version(conn)?, migrations::MIGRATIONS.len() as i64);
        assert_eq!(migrations::applied_versions(conn)?.len(), migrations::MIGRATIONS.len());
        let course_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM courses", [], |row| row.get(0))?;
        assert_eq!(course_count, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn file_database_uses_wal_and_persists() {
    let path = std::env::temp_dir().join(format!("noteforge-test-{}.db", Uuid::new_v4()));
    let course_id;
    {
        let db = Database::open(&path).expect("open file db");
        course_id = db
            .with_conn(|conn| {
                let journal: String = conn.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
                assert_eq!(journal.to_ascii_lowercase(), "wal");
                let course = repo::create_course(conn, &course_input("持久化测试"))?;
                Ok(course.id)
            })
            .unwrap();
        assert!(path.exists(), "database file should be created");
    }
    {
        let reopened = Database::open(&path).expect("reopen file db");
        let courses = reopened
            .with_conn(repo::list_courses)
            .expect("list courses after reopen");
        assert_eq!(courses.len(), 1);
        assert_eq!(courses[0].id, course_id);
        assert_eq!(courses[0].name, "持久化测试");
    }
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_file(path.with_extension("db-wal"));
    let _ = std::fs::remove_file(path.with_extension("db-shm"));
}

#[test]
fn course_note_crud_and_search_roundtrip() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let math = repo::create_course(conn, &course_input("高等数学"))?;
        let ds = repo::create_course(conn, &course_input("数据结构"))?;
        assert_eq!(repo::list_courses(conn)?.len(), 2);

        let tree = repo::create_note(
            conn,
            &note_input(
                &ds.id,
                "二叉树的遍历",
                "前序、中序、后序与层序遍历；递归栈深度等于树高。",
            ),
        )?;
        let limit_note = repo::create_note(
            conn,
            &note_input(&math.id, "两个重要极限", "等价无穷小替换是求极限的第一工具。"),
        )?;
        assert_eq!(tree.note_type, "note");
        assert_eq!(tree.tags, vec!["测试".to_string()]);
        assert_eq!(repo::get_course(conn, &ds.id)?.note_count, 1);

        let all = repo::list_notes(conn, None, None)?;
        assert_eq!(all.len(), 2);
        let ds_notes = repo::list_notes(conn, Some(&ds.id), None)?;
        assert_eq!(ds_notes.len(), 1);
        assert_eq!(ds_notes[0].id, tree.id);

        // 4+ characters exercise the FTS5 trigram index.
        let fts_hits = repo::search_notes(conn, "等价无穷小", Some(&math.id), Some(10))?;
        assert_eq!(fts_hits.len(), 1);
        assert_eq!(fts_hits[0].note.id, limit_note.id);
        assert!(fts_hits[0].snippet.contains('⟦'), "snippet should highlight the match");

        // 1-2 character queries fall back to LIKE so Chinese short words still work.
        let short_hits = repo::search_notes(conn, "树", None, Some(10))?;
        assert_eq!(short_hits.len(), 1);
        assert_eq!(short_hits[0].note.id, tree.id);

        // Course scoping must exclude notes from other courses.
        let scoped = repo::search_notes(conn, "遍历", Some(&math.id), Some(10))?;
        assert!(scoped.is_empty());

        let updated = repo::update_note(
            conn,
            &UpdateNoteInput {
                id: tree.id.clone(),
                title: Some("二叉树的四种遍历".into()),
                content_md: Some("前序、中序、后序、层序；广度优先搜索借助队列。".into()),
                note_type: Some("outline".into()),
                tags: Some(vec!["树".into(), "遍历".into(), "#树".into()]),
            },
        )?;
        assert_eq!(updated.title, "二叉树的四种遍历");
        assert_eq!(updated.note_type, "outline");
        assert_eq!(updated.tags, vec!["树".to_string(), "遍历".to_string()]);
        assert!(repo::search_notes(conn, "层序遍历", None, None)?.is_empty());
        assert_eq!(repo::search_notes(conn, "广度优先", None, None)?.len(), 1);

        repo::delete_note(conn, &tree.id)?;
        assert!(matches!(
            repo::get_note(conn, &tree.id),
            Err(AppError::NotFound(_))
        ));
        assert!(repo::search_notes(conn, "广度优先", None, None)?.is_empty());
        assert_eq!(repo::list_notes(conn, Some(&ds.id), None)?.len(), 0);

        // Deleting a course soft-deletes its notes as well.
        repo::delete_course(conn, &math.id)?;
        assert_eq!(repo::list_courses(conn)?.len(), 1);
        assert_eq!(repo::list_notes(conn, None, None)?.len(), 0);
        assert!(repo::search_notes(conn, "等价无穷小", None, None)?.is_empty());
        Ok(())
    })
    .unwrap();
}

#[test]
fn validation_and_constraints_are_enforced() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let invalid_color = repo::create_course(
            conn,
            &CreateCourseInput {
                name: "坏颜色".into(),
                semester: String::new(),
                color: Some("blue".into()),
                status: None,
                exam_date: None,
            },
        );
        assert!(matches!(invalid_color, Err(AppError::Validation(_))));

        let invalid_status = repo::create_course(
            conn,
            &CreateCourseInput {
                name: "坏状态".into(),
                semester: String::new(),
                color: None,
                status: Some("sleeping".into()),
                exam_date: None,
            },
        );
        assert!(matches!(invalid_status, Err(AppError::Validation(_))));

        let course = repo::create_course(conn, &course_input("编译原理"))?;
        let missing_course = repo::create_note(conn, &note_input("not-a-real-course", "x", "y"));
        assert!(matches!(missing_course, Err(AppError::NotFound(_))));

        let note = repo::create_note(conn, &note_input(&course.id, "   ", "正文"))?;
        assert_eq!(note.title, "未命名笔记");

        let bad_type = repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note.id.clone(),
                note_type: Some("blog".into()),
                ..Default::default()
            },
        );
        assert!(matches!(bad_type, Err(AppError::Validation(_))));

        let bad_update = repo::update_course(
            conn,
            &UpdateCourseInput {
                id: course.id.clone(),
                status: Some("unknown".into()),
                ..Default::default()
            },
        );
        assert!(matches!(bad_update, Err(AppError::Validation(_))));

        // Database-level CHECK constraint: excerpt rect_json must be valid JSON.
        let bad_excerpt = conn.execute(
            "INSERT INTO excerpts (id, document_id, page_number, excerpt_type, content_text, rect_json)
             VALUES ('e1', 'missing-doc', 1, 'text', 'hello', 'not-json')",
            [],
        );
        assert!(bad_excerpt.is_err());
        Ok(())
    })
    .unwrap();
}

#[test]
fn self_test_passes_and_leaves_no_data() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let report = db.with_conn(selftest::run).expect("self-test runs");
    assert!(report.ok, "self-test failed: {} | {:?}", report.summary, report.steps);
    assert_eq!(report.steps.len(), 7);
    assert!(report.steps.iter().all(|step| step.ok));

    db.with_conn(|conn| {
        let courses: i64 =
            conn.query_row("SELECT COUNT(*) FROM courses", [], |row| row.get(0))?;
        let notes: i64 = conn.query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))?;
        assert_eq!((courses, notes), (0, 0), "self-test must roll back all writes");
        Ok(())
    })
    .unwrap();
}

#[test]
fn seed_demo_data_is_idempotent_and_searchable() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let first = repo::seed_demo_data(conn)?;
        assert!(first.seeded);
        assert_eq!(first.courses, 2);
        assert_eq!(first.notes, 3);
        assert_eq!(repo::list_courses(conn)?.len(), 2);
        assert_eq!(repo::list_notes(conn, None, None)?.len(), 3);

        let second = repo::seed_demo_data(conn)?;
        assert!(!second.seeded);
        assert_eq!(repo::list_courses(conn)?.len(), 2);

        assert_eq!(repo::search_notes(conn, "等价无穷小", None, None)?.len(), 1);
        assert_eq!(repo::search_notes(conn, "期末重点", None, None)?.len(), 1);
        assert_eq!(repo::search_notes(conn, "遍历", None, None)?.len(), 1);
        Ok(())
    })
    .unwrap();
}

#[test]
fn search_notes_supports_multi_term_and_short_like_fallback() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("数据结构与算法"))?;
        let n1 = repo::create_note(
            conn,
            &CreateNoteInput {
                course_id: course.id.clone(),
                title: "二叉树层序遍历".into(),
                content_md: "使用队列实现广度优先遍历，时间复杂度 O(n)。".into(),
                note_type: Some("note".into()),
                tags: Some(vec!["树".into(), "BFS".into()]),
                document_id: None,
                parent_id: None,
            },
        )?;
        let _n2 = repo::create_note(
            conn,
            &CreateNoteInput {
                course_id: course.id.clone(),
                title: "红黑树性质".into(),
                content_md: "自平衡二叉查找树，插入删除均摊 O(log n)。".into(),
                note_type: Some("note".into()),
                tags: Some(vec!["树".into()]),
                document_id: None,
                parent_id: None,
            },
        )?;

        // Multi-term FTS5 query (both >= 3 chars, non-contiguous in text)
        let multi = repo::search_notes(conn, "二叉树 广度优先", Some(&course.id), None)?;
        assert_eq!(multi.len(), 1);
        assert_eq!(multi[0].note.id, n1.id);

        // Mixed short + long terms (falls back to multi-term LIKE AND)
        let mixed = repo::search_notes(conn, "树 广度优先", Some(&course.id), None)?;
        assert_eq!(mixed.len(), 1);
        assert_eq!(mixed[0].note.id, n1.id);

        // 1-char LIKE query matches both notes
        let short = repo::search_notes(conn, "树", Some(&course.id), None)?;
        assert_eq!(short.len(), 2);
        Ok(())
    })
    .unwrap();
}

#[test]
fn soft_delete_cascades_across_related_tables() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("操作系统"))?;
        let n1 = repo::create_note(conn, &note_input(&course.id, "进程调度", "时间片轮转"))?;
        let n2 = repo::create_note(
            conn,
            &CreateNoteInput {
                course_id: course.id.clone(),
                title: "多级反馈队列".into(),
                content_md: "子笔记".into(),
                note_type: None,
                tags: None,
                document_id: None,
                parent_id: Some(n1.id.clone()),
            },
        )?;

        let now = repo::now_iso();
        conn.execute(
            "INSERT INTO documents (id, course_id, title, file_path, file_type, page_count, created_at, updated_at)
             VALUES ('doc-1', ?1, '讲义.pdf', '/tmp/doc.pdf', 'pdf', 10, ?2, ?2)",
            rusqlite::params![course.id, now],
        )?;
        conn.execute(
            "INSERT INTO excerpts (id, document_id, page_number, excerpt_type, content_text, rect_json, created_at, updated_at)
             VALUES ('exc-1', 'doc-1', 1, 'text', '摘录', '{}', ?1, ?1)",
            rusqlite::params![now],
        )?;
        conn.execute(
            "INSERT INTO annotations (id, document_id, page_number, anno_type, geometry_json, created_at, updated_at)
             VALUES ('ann-1', 'doc-1', 1, 'highlight', '{}', ?1, ?1)",
            rusqlite::params![now],
        )?;
        conn.execute(
            "INSERT INTO note_links (id, source_note_id, target_note_id, link_type, created_at, updated_at)
             VALUES ('lnk-1', ?1, ?2, 'wikilink', ?3, ?3)",
            rusqlite::params![n1.id, n2.id, now],
        )?;
        conn.execute(
            "INSERT INTO flashcards (id, course_id, note_id, front_md, back_md, source_type, created_at, updated_at)
             VALUES ('card-1', ?1, ?2, 'Q', 'A', 'qa', ?3, ?3)",
            rusqlite::params![course.id, n1.id, now],
        )?;
        conn.execute(
            "INSERT INTO card_review_logs (id, card_id, rating, state, due, review, created_at, updated_at)
             VALUES ('log-1', 'card-1', 3, 1, ?1, ?1, ?1, ?1)",
            rusqlite::params![now],
        )?;
        conn.execute(
            "INSERT INTO ai_conversations (id, course_id, note_id, title, created_at, updated_at)
             VALUES ('conv-1', ?1, ?2, '讨论', ?3, ?3)",
            rusqlite::params![course.id, n1.id, now],
        )?;
        conn.execute(
            "INSERT INTO ai_messages (id, conversation_id, role, content_md, created_at, updated_at)
             VALUES ('msg-1', 'conv-1', 'user', 'hello', ?1, ?1)",
            rusqlite::params![now],
        )?;

        // Deleting n1 soft-deletes note_links but keeps the child note / flashcard / conversation
        // back-references intact so restore_note can fully undo the deletion.
        repo::delete_note(conn, &n1.id)?;
        let active_links: i64 = conn.query_row(
            "SELECT COUNT(*) FROM note_links WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(active_links, 0);
        let kept_parent: Option<String> = conn.query_row(
            "SELECT parent_id FROM notes WHERE id = ?1",
            rusqlite::params![n2.id],
            |r| r.get(0),
        )?;
        assert_eq!(kept_parent, Some(n1.id.clone()));
        let kept_card_note: Option<String> = conn.query_row(
            "SELECT note_id FROM flashcards WHERE id = 'card-1'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(kept_card_note, Some(n1.id.clone()));

        // Undo restores the note and its links; the back-references were never severed.
        let restored = repo::restore_note(conn, &n1.id)?;
        assert_eq!(restored.id, n1.id);
        let restored_parent: Option<String> = conn.query_row(
            "SELECT parent_id FROM notes WHERE id = ?1",
            rusqlite::params![n2.id],
            |r| r.get(0),
        )?;
        assert_eq!(restored_parent, Some(n1.id.clone()));
        let restored_links: i64 = conn.query_row(
            "SELECT COUNT(*) FROM note_links WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(restored_links, 1);
        // Delete again so the course cascade assertions below start from a consistent state.
        repo::delete_note(conn, &n1.id)?;

        // Deleting course cascades soft-delete to all remaining related tables.
        repo::delete_course(conn, &course.id)?;
        for table in [
            "courses",
            "notes",
            "documents",
            "excerpts",
            "annotations",
            "note_links",
            "flashcards",
            "card_review_logs",
            "ai_conversations",
            "ai_messages",
        ] {
            let active: i64 = conn.query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE deleted_at IS NULL"),
                [],
                |r| r.get(0),
            )?;
            assert_eq!(active, 0, "table {table} should have no active rows after delete_course");
        }
        Ok(())
    })
    .unwrap();
}

#[test]
fn flashcard_crud_and_review_roundtrip() {
    use noteforge_lib::db::flashcards;
    use noteforge_lib::models::{CreateFlashcardInput, ReviewFlashcardInput};

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("线性代数"))?;
        let card = flashcards::create_flashcard(
            conn,
            &CreateFlashcardInput {
                course_id: course.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "什么是矩阵的秩？".into(),
                back_md: "矩阵行向量组或列向量组的极大线性无关组所含向量的个数。".into(),
                source_type: Some("qa".into()),
                tags: Some(vec!["线代".into()]),
            },
        )?;
        assert_eq!(card.state, 0);
        assert_eq!(card.reps, 0);
        assert!(
            card.due.is_none(),
            "新建词卡（从数据库回读）due 必须为 NULL，首评后再由 FSRS 排程"
        );

        let due_before = flashcards::list_flashcards(conn, Some(&course.id), true, None)?;
        assert_eq!(due_before.len(), 1);

        let reviewed = flashcards::review_flashcard(
            conn,
            &ReviewFlashcardInput {
                id: card.id.clone(),
                rating: 3,
                duration_ms: Some(1200),
                short_interval_minutes: None,
            },
        )?;
        assert_eq!(reviewed.reps, 1);
        assert_eq!(reviewed.state, 2);

        // After rating 3 (Good), due is +1 day so it leaves the immediate due queue.
        let due_after = flashcards::list_flashcards(conn, Some(&course.id), true, None)?;
        assert_eq!(due_after.len(), 0);
        let all_cards = flashcards::list_flashcards(conn, Some(&course.id), false, None)?;
        assert_eq!(all_cards.len(), 1);

        flashcards::delete_flashcard(conn, &card.id)?;
        assert!(flashcards::list_flashcards(conn, Some(&course.id), false, None)?.is_empty());
        let active_logs: i64 = conn.query_row(
            "SELECT COUNT(*) FROM card_review_logs WHERE card_id = ?1 AND deleted_at IS NULL",
            rusqlite::params![card.id],
            |r| r.get(0),
        )?;
        assert_eq!(active_logs, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn flashcard_short_interval_relearn_uses_minutes() {
    use noteforge_lib::db::flashcards;
    use noteforge_lib::models::{CreateFlashcardInput, ReviewFlashcardInput};

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("单词本"))?;
        let card = flashcards::create_flashcard(
            conn,
            &CreateFlashcardInput {
                course_id: course.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "favorable\n/ˈfeɪvərəbl/".into(),
                back_md: "释义：有利的".into(),
                source_type: Some("manual".into()),
                tags: Some(vec!["vocab".into()]),
            },
        )?;
        // 「模糊 / 困难」(rating 2) 带 10 分钟短时重学步：状态回到学习中，约 10 分钟后到期。
        let reviewed = flashcards::review_flashcard(
            conn,
            &ReviewFlashcardInput {
                id: card.id.clone(),
                rating: 2,
                duration_ms: None,
                short_interval_minutes: Some(10),
            },
        )?;
        assert_eq!(reviewed.state, 1);
        assert_eq!(reviewed.reps, 1);
        assert!(reviewed.stability > 0.0);
        let stored_scheduled_days: f64 = conn.query_row(
            "SELECT scheduled_days FROM flashcards WHERE id = ?1",
            rusqlite::params![card.id],
            |row| row.get(0),
        )?;
        assert_eq!(stored_scheduled_days, 0.0);
        let minutes_to_due: f64 = conn.query_row(
            "SELECT (julianday(due) - julianday('now')) * 1440.0 FROM flashcards WHERE id = ?1",
            rusqlite::params![card.id],
            |row| row.get(0),
        )?;
        assert!(
            (8.5..=10.5).contains(&minutes_to_due),
            "short relearn due should be ~10 minutes away, got {minutes_to_due}"
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn review_days_lists_distinct_active_days_and_drops_undone_logs() {
    use noteforge_lib::db::flashcards;
    use noteforge_lib::models::{CreateFlashcardInput, ReviewFlashcardInput, UndoFlashcardReviewInput};

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("概率论"))?;
        let make_card = |front: &str| {
            flashcards::create_flashcard(
                conn,
                &CreateFlashcardInput {
                    course_id: course.id.clone(),
                    note_id: None,
                    excerpt_id: None,
                    front_md: front.into(),
                    back_md: "答案".into(),
                    source_type: Some("manual".into()),
                    tags: None,
                },
            )
        };
        let card_a = make_card("全概率公式？")?;
        let card_b = make_card("贝叶斯公式？")?;
        assert!(flashcards::list_review_days(conn, None)?.is_empty());

        let before_a = card_a.clone();
        let before_b = card_b.clone();
        flashcards::review_flashcard(
            conn,
            &ReviewFlashcardInput {
                id: card_a.id.clone(),
                rating: 3,
                duration_ms: None,
                short_interval_minutes: None,
            },
        )?;
        flashcards::review_flashcard(
            conn,
            &ReviewFlashcardInput {
                id: card_b.id.clone(),
                rating: 2,
                duration_ms: None,
                short_interval_minutes: None,
            },
        )?;
        let days = flashcards::list_review_days(conn, None)?;
        assert_eq!(days.len(), 1, "two reviews on the same local day collapse into one entry");
        assert_eq!(days[0].len(), 10, "day key is YYYY-MM-DD");
        assert_eq!(flashcards::list_review_days(conn, Some(1))?.len(), 1);

        // 按天聚合：同一天 2 次复习，其中 1 次评分 >= 3（良好）。
        let stats = flashcards::review_day_stats(conn, Some(28))?;
        assert_eq!(stats.len(), 1);
        assert_eq!(stats[0].day.len(), 10);
        assert_eq!(stats[0].reviews, 2);
        assert_eq!(stats[0].good, 1);

        // 撤销 A 的评分后，A 的日志被软删除；B 当天仍有一条，所以这一天还在。
        flashcards::undo_flashcard_review(
            conn,
            &UndoFlashcardReviewInput {
                id: card_a.id.clone(),
                state: before_a.state,
                due: before_a.due.clone(),
                stability: before_a.stability,
                difficulty: before_a.difficulty,
                reps: before_a.reps,
                lapses: before_a.lapses,
                last_review: before_a.last_review.clone(),
            },
        )?;
        assert_eq!(flashcards::list_review_days(conn, None)?.len(), 1);

        // 再撤销 B：当天已没有任何有效日志，这一天从连续天数里消失。
        flashcards::undo_flashcard_review(
            conn,
            &UndoFlashcardReviewInput {
                id: card_b.id.clone(),
                state: before_b.state,
                due: before_b.due.clone(),
                stability: before_b.stability,
                difficulty: before_b.difficulty,
                reps: before_b.reps,
                lapses: before_b.lapses,
                last_review: before_b.last_review.clone(),
            },
        )?;
        assert!(flashcards::list_review_days(conn, None)?.is_empty());
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_bundle_lww_and_tombstone_roundtrip() {
    use noteforge_lib::db::{flashcards, sync};
    use noteforge_lib::models::{CreateFlashcardInput, UpdateNoteInput};

    let device_a = Database::open_in_memory().expect("open device A");
    let device_b = Database::open_in_memory().expect("open device B");

    let bundle_from_a = device_a
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("计算机网络"))?;
            let note = repo::create_note(conn, &note_input(&course.id, "TCP 拥塞控制", "慢开始与拥塞避免"))?;
            flashcards::create_flashcard(
                conn,
                &CreateFlashcardInput {
                    course_id: course.id.clone(),
                    note_id: Some(note.id.clone()),
                    excerpt_id: None,
                    front_md: "TCP 慢开始窗口如何增长？".into(),
                    back_md: "每经过一个 RTT 指数翻倍".into(),
                    source_type: Some("qa".into()),
                    tags: None,
                },
            )?;
            sync::export_sync_bundle(conn, None)
        })
        .unwrap();

    // Device B imports A's initial bundle.
    let merge1 = device_b
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle_from_a))
        .unwrap();
    assert_eq!(merge1.courses_inserted, 1);
    assert_eq!(merge1.notes_inserted, 1);
    assert_eq!(merge1.flashcards_inserted, 1);

    // Device A updates the note, then Device B imports the incremental update.
    let note_id = bundle_from_a.notes[0].id.clone();
    let updated_bundle = device_a
        .with_conn(|conn| {
            repo::update_note(
                conn,
                &UpdateNoteInput {
                    id: note_id.clone(),
                    content_md: Some("慢开始、拥塞避免、快重传、快恢复".into()),
                    ..Default::default()
                },
            )?;
            sync::export_sync_bundle(conn, Some(&bundle_from_a.exported_at))
        })
        .unwrap();
    let merge2 = device_b
        .with_conn(|conn| sync::import_sync_bundle(conn, &updated_bundle))
        .unwrap();
    assert_eq!(merge2.notes_updated, 1);
    device_b
        .with_conn(|conn| {
            let synced_note = repo::get_note(conn, &note_id)?;
            assert!(synced_note.content_md.contains("快恢复"));
            assert_eq!(repo::search_notes(conn, "快恢复", None, None)?.len(), 1);
            Ok(())
        })
        .unwrap();

    // Re-importing an older bundle does not overwrite newer data (LWW).
    let merge_stale = device_b
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle_from_a))
        .unwrap();
    assert_eq!(merge_stale.notes_updated, 0);
    assert!(merge_stale.skipped_older >= 1);
}

#[test]
fn reading_library_articles_and_translations_sync_via_feed() {
    use noteforge_lib::db::{reading, sync_v2};
    use noteforge_lib::models::{SyncReadingArticleRow, SyncReadingTranslationRow};

    let device_a = Database::open_in_memory().expect("open device A");
    let device_b = Database::open_in_memory().expect("open device B");

    device_a
        .with_conn(|conn| {
            reading::upsert_articles(
                conn,
                &[SyncReadingArticleRow {
                    id: "article-a1".into(),
                    title: "Deliberate Practice".into(),
                    content: "Paragraph one.\n\nParagraph two.".into(),
                    source: "粘贴".into(),
                    cover_url: None,
                    source_doc_id: None,
                    source_page: None,
                    created_at: 1_700_000_000_000,
                    updated_at: 1_700_000_000_000,
                    deleted_at: None,
                }],
            )?;
            reading::upsert_translations(
                conn,
                &[
                    SyncReadingTranslationRow {
                        id: "article-a1:0:abc".into(),
                        article_id: "article-a1".into(),
                        text: "第一段译文".into(),
                        created_at: 1_700_000_000_100,
                        updated_at: 1_700_000_000_100,
                        deleted_at: None,
                    },
                    SyncReadingTranslationRow {
                        id: "article-a1:1:def".into(),
                        article_id: "article-a1".into(),
                        text: "第二段译文".into(),
                        created_at: 1_700_000_000_100,
                        updated_at: 1_700_000_000_100,
                        deleted_at: None,
                    },
                ],
            )?;
            // 三行写入都要进 sync-v2 变更流（否则同步 feed 不会带上它们）。
            let changes: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sync_changes WHERE entity_type IN ('reading_article', 'reading_translation')",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(changes, 3, "reading writes must be logged as sync changes");
            Ok(())
        })
        .unwrap();

    // A 的 feed 同步到 B：文章 + 两段译文都到达，译文缓存复用后 B 无需再次调用 AI。
    let feed = device_a
        .with_conn(|conn| sync_v2::export_sync_feed(conn))
        .unwrap();
    assert_eq!(feed.bundle.reading_articles.len(), 1);
    assert_eq!(feed.bundle.reading_translations.len(), 2);
    let report = device_b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed, None))
        .unwrap();
    assert!(report.merge.changed_rows >= 3);
    device_b
        .with_conn(|conn| {
            let lib = reading::list_library(conn)?;
            assert_eq!(lib.articles.len(), 1);
            assert_eq!(lib.articles[0].title, "Deliberate Practice");
            assert_eq!(lib.translations.len(), 2);
            Ok(())
        })
        .unwrap();

    // A 删除文章 → 墓碑随 feed 传播到 B。
    device_a
        .with_conn(|conn| reading::delete_article(conn, "article-a1"))
        .unwrap();
    let feed2 = device_a
        .with_conn(|conn| sync_v2::export_sync_feed(conn))
        .unwrap();
    device_b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed2, None))
        .unwrap();
    device_b
        .with_conn(|conn| {
            let lib = reading::list_library(conn)?;
            assert_eq!(lib.articles.len(), 1, "tombstone row stays for merge");
            assert!(lib.articles[0].deleted_at.is_some(), "delete must propagate as tombstone");
            Ok(())
        })
        .unwrap();

    // 旧数据的 LWW：B 上已有较新内容时，旧 bundle 不会覆盖它。
    let stale_bundle = noteforge_lib::models::SyncBundle {
        schema_version: 12,
        exported_at: "2026-01-01T00:00:00.000Z".into(),
        since: None,
        courses: vec![],
        notes: vec![],
        flashcards: vec![],
        card_review_logs: vec![],
        documents: vec![],
        excerpts: vec![],
        annotations: vec![],
        harness_tasks: vec![],
        deadlines: vec![],
        ai_providers: vec![],
        reading_articles: vec![SyncReadingArticleRow {
            id: "article-a1".into(),
            title: "Older Title".into(),
            content: "Old content".into(),
            source: "粘贴".into(),
            cover_url: None,
            source_doc_id: None,
            source_page: None,
            created_at: 1_600_000_000_000,
            updated_at: 1_600_000_000_000,
            deleted_at: None,
        }],
        reading_translations: vec![],
        study_goals: vec![],
        kv_states: vec![],
        ai_conversations: vec![],
        ai_messages: vec![],
        note_revisions: vec![],
        export_warnings: vec![],
    };
    device_b
        .with_conn(|conn| {
            sync::import_sync_bundle(conn, &stale_bundle)?;
            let lib = reading::list_library(conn)?;
            assert_eq!(lib.articles[0].title, "Deliberate Practice");
            Ok(())
        })
        .unwrap();
}

#[test]
fn study_goals_sync_via_feed_and_bundle_with_lww() {
    use noteforge_lib::db::{study_goals, sync, sync_v2};
    use noteforge_lib::models::SyncStudyGoalRow;

    let device_a = Database::open_in_memory().expect("open device A");
    let device_b = Database::open_in_memory().expect("open device B");

    device_a
        .with_conn(|conn| {
            study_goals::upsert_goal(
                conn,
                &SyncStudyGoalRow {
                    id: "vocab_daily_goal".into(),
                    value: 45,
                    updated_at: 1_700_000_000_000,
                },
            )?;
            study_goals::upsert_goal(
                conn,
                &SyncStudyGoalRow {
                    id: "flashcard_daily_goal".into(),
                    value: 60,
                    updated_at: 1_700_000_000_000,
                },
            )?;
            let changes: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sync_changes WHERE entity_type = 'study_goal'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(changes, 2, "study goal writes must be logged as sync changes");
            Ok(())
        })
        .unwrap();

    let feed = device_a
        .with_conn(|conn| sync_v2::export_sync_feed(conn))
        .unwrap();
    assert_eq!(feed.bundle.study_goals.len(), 2);
    let report = device_b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed, None))
        .unwrap();
    assert!(report.merge.changed_rows >= 2);
    device_b
        .with_conn(|conn| {
            let goals = study_goals::list_goals(conn)?;
            let vocab = goals.iter().find(|g| g.id == "vocab_daily_goal").unwrap();
            let flash = goals.iter().find(|g| g.id == "flashcard_daily_goal").unwrap();
            assert_eq!(vocab.value, 45);
            assert_eq!(flash.value, 60);
            Ok(())
        })
        .unwrap();

    // B 调高单词目标后，通过同步包 LWW 回到 A；A 的旧包不会覆盖 B 的新值。
    device_b
        .with_conn(|conn| {
            study_goals::upsert_goal(
                conn,
                &SyncStudyGoalRow {
                    id: "vocab_daily_goal".into(),
                    value: 80,
                    updated_at: 1_700_000_000_500,
                },
            )?;
            let bundle = sync::export_sync_bundle(conn, None)?;
            assert_eq!(bundle.study_goals.len(), 2);
            Ok(bundle)
        })
        .map(|bundle| {
            device_a
                .with_conn(|conn| {
                    sync::import_sync_bundle(conn, &bundle)?;
                    let goals = study_goals::list_goals(conn)?;
                    let vocab = goals.iter().find(|g| g.id == "vocab_daily_goal").unwrap();
                    assert_eq!(vocab.value, 80);
                    Ok(())
                })
                .unwrap();
            device_b
                .with_conn(|conn| {
                    let old_bundle = sync::export_sync_bundle(conn, None)?;
                    let stale = noteforge_lib::models::SyncBundle {
                        study_goals: vec![SyncStudyGoalRow {
                            id: "vocab_daily_goal".into(),
                            value: 45,
                            updated_at: 1_700_000_000_000,
                        }],
                        ..old_bundle
                    };
                    sync::import_sync_bundle(conn, &stale)?;
                    let goals = study_goals::list_goals(conn)?;
                    let vocab = goals.iter().find(|g| g.id == "vocab_daily_goal").unwrap();
                    assert_eq!(vocab.value, 80, "older goal bundle must not overwrite newer value");
                    Ok(())
                })
                .unwrap();
        })
        .unwrap();
}

#[test]
fn user_state_kv_ai_history_and_note_revisions_sync() {
    use noteforge_lib::db::{sync_kv, sync, sync_v2};
    use noteforge_lib::models::SyncKvRow;

    let device_a = Database::open_in_memory().expect("open device A");
    let device_b = Database::open_in_memory().expect("open device B");

    device_a
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("同步测试课程"))?;
            let note = repo::create_note(conn, &note_input(&course.id, "旧标题", "旧内容"))?;
            sync_kv::upsert_row(
                conn,
                &SyncKvRow {
                    id: "timetable".into(),
                    value: "{\"slots\":[]}".into(),
                    updated_at: 1_700_000_000_000,
                },
            )?;
            sync_kv::upsert_row(
                conn,
                &SyncKvRow {
                    id: "bookmarks:doc-1".into(),
                    value: "[{\"page\":3,\"createdAt\":\"2026-01-01\"}]".into(),
                    updated_at: 1_700_000_000_100,
                },
            )?;
            conn.execute(
                "INSERT INTO ai_conversations
                    (id, course_id, note_id, provider_id, title, created_at, updated_at)
                 VALUES ('conv-1', ?1, ?2, NULL, '同步对话', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
                rusqlite::params![course.id, note.id],
            )?;
            conn.execute(
                "INSERT INTO ai_messages
                    (id, conversation_id, role, content_md, attachments_json, created_at, updated_at)
                 VALUES ('msg-1', 'conv-1', 'user', '你好', '[]', '2026-01-01T00:00:01.000Z', '2026-01-01T00:00:01.000Z')",
                [],
            )?;
            conn.execute(
                "INSERT INTO note_revisions
                    (id, note_id, course_id, title, content_md, note_type, tags_json, source, created_at)
                 VALUES ('rev-1', ?1, ?2, '旧标题', '旧内容', 'note', '[]', 'update', '2026-01-01T00:00:02.000Z')",
                rusqlite::params![note.id, course.id],
            )?;
            Ok(())
        })
        .unwrap();

    let feed = device_a
        .with_conn(|conn| sync_v2::export_sync_feed(conn))
        .unwrap();
    device_b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed, None))
        .unwrap();

    device_b
        .with_conn(|conn| {
            let kv = sync_kv::list_rows(conn)?;
            assert_eq!(kv.len(), 2);
            assert_eq!(kv.iter().find(|r| r.id == "timetable").unwrap().value, "{\"slots\":[]}");
            assert_eq!(
                kv.iter().find(|r| r.id == "bookmarks:doc-1").unwrap().value,
                "[{\"page\":3,\"createdAt\":\"2026-01-01\"}]"
            );
            let (conv_title, msg_content): (String, String) = conn.query_row(
                "SELECT c.title, m.content_md FROM ai_conversations c
                   JOIN ai_messages m ON m.conversation_id = c.id
                  WHERE c.id = 'conv-1' AND m.id = 'msg-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            assert_eq!(conv_title, "同步对话");
            assert_eq!(msg_content, "你好");
            let rev_title: String = conn.query_row(
                "SELECT title FROM note_revisions WHERE id = 'rev-1'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(rev_title, "旧标题");

            // 旧 KV 时间戳不得覆盖 B 上较新的值。
            sync_kv::upsert_row(
                conn,
                &SyncKvRow {
                    id: "timetable".into(),
                    value: "{\"slots\":[{\"id\":\"new\"}]}".into(),
                    updated_at: 1_800_000_000_000,
                },
            )?;
            let old_bundle = sync::export_sync_bundle(conn, None)?;
            let stale = noteforge_lib::models::SyncBundle {
                kv_states: vec![SyncKvRow {
                    id: "timetable".into(),
                    value: "{\"slots\":[]}".into(),
                    updated_at: 1_700_000_000_000,
                }],
                ..old_bundle
            };
            sync::import_sync_bundle(conn, &stale)?;
            assert_eq!(
                sync_kv::get_value(conn, "timetable")?.as_deref(),
                Some("{\"slots\":[{\"id\":\"new\"}]}")
            );
            Ok(())
        })
        .unwrap();
}

#[test]
fn sync_bundle_preserves_documents_excerpts_annotations_and_links() {
    use noteforge_lib::db::{documents, flashcards, sync};
    use noteforge_lib::models::{
        CreateAnnotationInput, CreateDocumentInput, CreateExcerptInput, CreateFlashcardInput,
        CreateNoteInput,
    };

    let device_a = Database::open_in_memory().expect("open device A");
    let device_b = Database::open_in_memory().expect("open device B");

    let bundle = device_a
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("线性代数"))?;
            let doc = documents::create_document(
                conn,
                &CreateDocumentInput {
                    course_id: course.id.clone(),
                    title: "行列式讲义".into(),
                    file_path: "D:\\study\\linear.pdf".into(),
                    file_type: Some("pdf".into()),
                    page_count: Some(12),
                },
            )?;
            let excerpt = documents::create_excerpt(
                conn,
                &CreateExcerptInput {
                    document_id: doc.id.clone(),
                    page_number: Some(3),
                    excerpt_type: Some("text".into()),
                    content_text: "行列式按行展开".into(),
                    image_path: None,
                },
            )?;
            documents::create_annotation(
                conn,
                &CreateAnnotationInput {
                    document_id: doc.id.clone(),
                    page_number: 3,
                    anno_type: Some("ink".into()),
                    color: Some("#142238".into()),
                    geometry_json: r#"{"points":[[0.1,0.2]],"width":2}"#.into(),
                    comment: None,
                },
            )?;
            let parent = repo::create_note(
                conn,
                &CreateNoteInput {
                    course_id: course.id.clone(),
                    title: "行列式".into(),
                    content_md: "定义".into(),
                    note_type: None,
                    tags: None,
                    document_id: Some(doc.id.clone()),
                    parent_id: None,
                },
            )?;
            repo::create_note(
                conn,
                &CreateNoteInput {
                    course_id: course.id.clone(),
                    title: "余子式".into(),
                    content_md: "子笔记".into(),
                    note_type: None,
                    tags: None,
                    document_id: Some(doc.id.clone()),
                    parent_id: Some(parent.id.clone()),
                },
            )?;
            flashcards::create_flashcard(
                conn,
                &CreateFlashcardInput {
                    course_id: course.id.clone(),
                    note_id: Some(parent.id.clone()),
                    excerpt_id: Some(excerpt.id.clone()),
                    front_md: "什么是余子式？".into(),
                    back_md: "去掉所在行与列后的行列式".into(),
                    source_type: Some("excerpt".into()),
                    tags: None,
                },
            )?;
            sync::export_sync_bundle(conn, None)
        })
        .unwrap();

    let merge = device_b
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle))
        .unwrap();
    assert_eq!(merge.courses_inserted, 1);
    assert_eq!(merge.notes_inserted, 2);
    assert_eq!(merge.flashcards_inserted, 1);

    device_b
        .with_conn(|conn| {
            let docs = documents::list_documents(conn, None)?;
            assert_eq!(docs.len(), 1);
            let excerpts = documents::list_excerpts(conn, &docs[0].id)?;
            assert_eq!(excerpts.len(), 1, "excerpts must survive sync import (rect_json NOT NULL)");
            assert_eq!(excerpts[0].page_number, 3);
            assert_eq!(documents::list_annotations(conn, &docs[0].id, None)?.len(), 1);

            let notes = repo::list_notes(conn, None, None)?;
            assert_eq!(notes.len(), 2);
            let parent = notes.iter().find(|n| n.title == "行列式").unwrap();
            let child = notes.iter().find(|n| n.title == "余子式").unwrap();
            assert_eq!(parent.document_id.as_deref(), Some(docs[0].id.as_str()));
            assert_eq!(child.document_id.as_deref(), Some(docs[0].id.as_str()));
            assert_eq!(child.parent_id.as_deref(), Some(parent.id.as_str()));

            let cards = flashcards::list_flashcards(conn, None, false, None)?;
            assert_eq!(cards.len(), 1);
            assert_eq!(cards[0].note_id.as_deref(), Some(parent.id.as_str()));
            assert_eq!(cards[0].excerpt_id.as_deref(), Some(excerpts[0].id.as_str()));
            Ok(())
        })
        .unwrap();

    // Legacy bundles without rectJson must still import (falls back to "{}").
    let mut legacy_bundle = bundle.clone();
    legacy_bundle.excerpts[0].rect_json = None;
    let device_legacy = Database::open_in_memory().expect("open legacy device");
    let legacy_merge = device_legacy
        .with_conn(|conn| sync::import_sync_bundle(conn, &legacy_bundle))
        .unwrap();
    assert_eq!(legacy_merge.notes_inserted, 2);
    device_legacy
        .with_conn(|conn| {
            let docs = documents::list_documents(conn, None)?;
            assert_eq!(documents::list_excerpts(conn, &docs[0].id)?.len(), 1);
            Ok(())
        })
        .unwrap();

    // Incremental/orphan bundles referencing missing parents are skipped instead of failing.
    let mut orphan_bundle = bundle.clone();
    orphan_bundle.courses.clear();
    orphan_bundle.documents.clear();
    orphan_bundle.excerpts.clear();
    orphan_bundle.annotations.clear();
    orphan_bundle.flashcards.clear();
    orphan_bundle.notes.truncate(1);
    orphan_bundle.notes[0].id = "orphan-note".into();
    orphan_bundle.notes[0].course_id = "missing-course".into();
    let device_orphan = Database::open_in_memory().expect("open orphan device");
    let orphan_merge = device_orphan
        .with_conn(|conn| sync::import_sync_bundle(conn, &orphan_bundle))
        .unwrap();
    assert_eq!(orphan_merge.notes_inserted, 0);
    assert!(orphan_merge.skipped_older >= 1);
}

#[test]
fn document_excerpt_crud_and_cascade_roundtrip() {
    use noteforge_lib::db::documents;
    use noteforge_lib::models::{CreateDocumentInput, CreateExcerptInput};

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("概率论"))?;
        let doc = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: course.id.clone(),
                title: "贝叶斯定理板书".into(),
                file_path: "D:\\study\\bayes.png".into(),
                file_type: Some("other".into()),
                page_count: Some(1),
            },
        )?;
        assert_eq!(documents::list_documents(conn, Some(&course.id))?.len(), 1);

        let exc = documents::create_excerpt(
            conn,
            &CreateExcerptInput {
                document_id: doc.id.clone(),
                page_number: Some(1),
                excerpt_type: Some("image_crop".into()),
                content_text: "P(A|B) = P(B|A)P(A) / P(B)".into(),
                image_path: Some("D:\\study\\bayes.png".into()),
            },
        )?;
        assert_eq!(exc.excerpt_type, "image_crop");
        assert_eq!(documents::list_excerpts(conn, &doc.id)?.len(), 1);

        documents::delete_excerpt(conn, &exc.id)?;
        assert!(documents::list_excerpts(conn, &doc.id)?.is_empty());
        assert!(matches!(
            documents::delete_excerpt(conn, &exc.id),
            Err(AppError::NotFound(_))
        ));
        documents::restore_excerpt(conn, &exc.id)?;
        assert_eq!(documents::list_excerpts(conn, &doc.id)?.len(), 1);

        documents::delete_document(conn, &doc.id)?;
        assert!(documents::list_documents(conn, Some(&course.id))?.is_empty());
        assert!(documents::list_excerpts(conn, &doc.id)?.is_empty());
        assert!(matches!(
            documents::restore_excerpt(conn, &exc.id),
            Err(AppError::NotFound(_))
        ));
        Ok(())
    })
    .unwrap();
}

#[test]
fn ocr_text_normalization_keeps_queries_matchable() {
    // Windows OCR spaces out every CJK glyph; a search for「复合映射」must work.
    assert_eq!(
        documents::normalize_ocr_text("由 复 合 映 射 的 定 义 可 知 ， 映 射 g 和 f 构成"),
        "由复合映射的定义可知，映射 g 和 f 构成"
    );
    assert_eq!(documents::normalize_ocr_text("第 20 页 （ 续 ）"), "第20页（续）");
    assert_eq!(documents::normalize_ocr_text("  秩   rank(A)   =   2  "), "秩 rank(A) = 2");
    assert_eq!(documents::normalize_ocr_text("\n\n"), "");
}

#[test]
fn excerpt_text_backfill_fills_only_empty_image_excerpts() {
    use noteforge_lib::models::{CreateDocumentInput, CreateExcerptInput};

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("线性代数"))?;
        let doc = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: course.id.clone(),
                title: "行列式定义".into(),
                file_path: "D:\\study\\det.pdf".into(),
                file_type: Some("pdf".into()),
                page_count: Some(1),
            },
        )?;
        let make = |caption: &str| -> AppResult<noteforge_lib::models::ExcerptItem> {
            documents::create_excerpt(
                conn,
                &CreateExcerptInput {
                    document_id: doc.id.clone(),
                    page_number: Some(1),
                    excerpt_type: Some("image_crop".into()),
                    content_text: caption.to_string(),
                    image_path: Some("D:\\study\\crop.png".into()),
                },
            )
        };

        // A caption-free clip is the OCR work list and gets filled exactly once.
        let blank = make("")?;
        let pending = documents::list_image_excerpts_without_text(conn)?;
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].0, blank.id);
        assert!(!documents::set_excerpt_text_if_empty(conn, &blank.id, "  ")?);
        assert!(documents::set_excerpt_text_if_empty(conn, &blank.id, "三阶行列式按第一行展开")?);
        assert!(
            documents::list_image_excerpts_without_text(conn)?.is_empty(),
            "filled excerpt must leave the work list"
        );
        // Idempotent: an existing text (user-typed or earlier OCR) is never replaced.
        assert!(!documents::set_excerpt_text_if_empty(conn, &blank.id, "第二次识别")?);

        // An excerpt the user already captioned is never in the work list.
        let captioned = make("老师板书：余子式代数余子式")?;
        assert!(!documents::set_excerpt_text_if_empty(conn, &captioned.id, "覆盖？")?);
        let texts: Vec<String> = documents::list_excerpts(conn, &doc.id)?
            .into_iter()
            .map(|item| item.content_text)
            .collect();
        assert!(texts.contains(&"三阶行列式按第一行展开".to_string()));
        assert!(texts.contains(&"老师板书：余子式代数余子式".to_string()));
        Ok(())
    })
    .unwrap();
}

#[test]
fn ai_provider_conversation_and_rag_roundtrip() {
    use noteforge_lib::db::ai;
    use noteforge_lib::models::SaveAiProviderInput;

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("机器学习"))?;
        repo::create_note(
            conn,
            &note_input(&course.id, "梯度下降法", "通过负梯度方向迭代更新参数以最小化损失函数。"),
        )?;

        let provider = ai::save_ai_provider(
            conn,
            &SaveAiProviderInput {
                id: None,
                name: "本地 Ollama".into(),
                provider_type: "ollama".into(),
                base_url: "http://localhost:11434/v1/".into(),
                model: "qwen2.5:7b".into(),
                api_key: "ollama".into(),
                is_default: true,
            },
        )?;
        assert_eq!(provider.base_url, "http://localhost:11434/v1");
        assert!(provider.is_default);

        let rag = ai::build_ai_rag_context(conn, "梯度下降", Some(&course.id), Some(5))?;
        assert_eq!(rag.matched_count, 1);
        assert!(rag.context_text.contains("梯度下降法"));

        let conv = ai::create_ai_conversation(
            conn,
            Some(&course.id),
            Some(&provider.id),
            "梯度下降答疑",
        )?;
        ai::append_ai_message(conn, &conv.id, "user", "学习率太大怎么办？")?;
        ai::append_ai_message(conn, &conv.id, "assistant", "会导致震荡不收敛，可减小学习率或使用余弦退火。")?;
        let msgs = ai::list_ai_messages(conn, &conv.id)?;
        assert_eq!(msgs.len(), 2);

        ai::delete_ai_provider(conn, &provider.id)?;
        assert!(ai::list_ai_providers(conn)?.is_empty());
        Ok(())
    })
    .unwrap();
}

#[test]
fn wikilinks_sync_on_note_create_and_update() {
    use noteforge_lib::models::UpdateNoteInput;

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("图论"))?;
        let target = repo::create_note(conn, &note_input(&course.id, "Dijkstra 算法", "单源最短路"))?;
        let src = repo::create_note(
            conn,
            &note_input(&course.id, "最短路对比", "详见 [[Dijkstra 算法]]"),
        )?;

        let links: i64 = conn.query_row(
            "SELECT COUNT(*) FROM note_links
              WHERE source_note_id = ?1 AND target_note_id = ?2 AND link_type = 'wikilink' AND deleted_at IS NULL",
            rusqlite::params![src.id, target.id],
            |r| r.get(0),
        )?;
        assert_eq!(links, 1);

        // Removing the [[wikilink]] soft-deletes the active link.
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: src.id.clone(),
                content_md: Some("已移除双链".into()),
                ..Default::default()
            },
        )?;
        let active_after: i64 = conn.query_row(
            "SELECT COUNT(*) FROM note_links WHERE source_note_id = ?1 AND deleted_at IS NULL",
            rusqlite::params![src.id],
            |r| r.get(0),
        )?;
        assert_eq!(active_after, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn exam_date_and_sprint_pack_roundtrip() {
    use noteforge_lib::db::{flashcards, system};
    use noteforge_lib::models::{CreateFlashcardInput, ReviewFlashcardInput};

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let course = repo::create_course(
            conn,
            &CreateCourseInput {
                name: "考研政治".into(),
                semester: "2027 考研".into(),
                color: None,
                status: Some("exam_sprint".into()),
                exam_date: Some("2026-12-20".into()),
            },
        )?;
        assert_eq!(course.exam_date.as_deref(), Some("2026-12-20"));

        repo::create_note(
            conn,
            &CreateNoteInput {
                course_id: course.id.clone(),
                title: "马原易错点".into(),
                content_md: "社会存在决定社会意识".into(),
                note_type: Some("mistake".into()),
                tags: None,
                document_id: None,
                parent_id: None,
            },
        )?;
        let card = flashcards::create_flashcard(
            conn,
            &CreateFlashcardInput {
                course_id: course.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "矛盾的普遍性与特殊性关系？".into(),
                back_md: "共性与个性的辩证统一".into(),
                source_type: Some("qa".into()),
                tags: None,
            },
        )?;
        // Rating 1 increments lapses so the card is included in the sprint pack.
        flashcards::review_flashcard(
            conn,
            &ReviewFlashcardInput {
                id: card.id.clone(),
                rating: 1,
                duration_ms: None,
                short_interval_minutes: None,
            },
        )?;

        let pack = system::export_exam_sprint_pack(conn, Some(&course.id))?;
        assert_eq!(pack.note_count, 1);
        assert!(pack.markdown.contains("马原易错点"));
        assert!(pack.markdown.contains("矛盾的普遍性与特殊性关系"));
        assert!(pack.markdown.contains("2026-12-20"));
        Ok(())
    })
    .unwrap();
}

#[test]
fn document_import_and_handwriting_annotations_roundtrip() {
    use noteforge_lib::db::documents;
    use noteforge_lib::models::CreateAnnotationInput;

    let db = Database::open_in_memory().expect("open in-memory db");
    let lib_dir = std::env::temp_dir().join(format!("noteforge-lib-test-{}", std::process::id()));
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("高等数学"))?;
        let doc = documents::import_document_bytes(
            conn,
            &lib_dir,
            &course.id,
            "微积分讲义",
            "calc.txt",
            "markdown",
            b"Taylor expansion",
        )?;
        let read_back = documents::read_document_bytes(conn, &doc.id)?;
        assert_eq!(read_back, b"Taylor expansion");

        let a1 = documents::create_annotation(
            conn,
            &CreateAnnotationInput {
                document_id: doc.id.clone(),
                page_number: 1,
                anno_type: Some("ink".into()),
                color: Some("#142238".into()),
                geometry_json: r#"{"points":[[0.1,0.2],[0.3,0.4]],"width":2}"#.into(),
                comment: None,
            },
        )?;
        assert_eq!(documents::list_annotations(conn, &doc.id, Some(1))?.len(), 1);
        documents::delete_annotation(conn, &a1.id)?;
        assert!(documents::list_annotations(conn, &doc.id, Some(1))?.is_empty());

        documents::create_annotation(
            conn,
            &CreateAnnotationInput {
                document_id: doc.id.clone(),
                page_number: 2,
                anno_type: Some("highlight".into()),
                color: Some("#f59e0b".into()),
                geometry_json: r#"{"points":[[0.2,0.2],[0.8,0.2]],"width":6}"#.into(),
                comment: None,
            },
        )?;
        documents::clear_page_annotations(conn, &doc.id, 2)?;
        assert!(documents::list_annotations(conn, &doc.id, Some(2))?.is_empty());
        Ok(())
    })
    .unwrap();
    let _ = std::fs::remove_dir_all(&lib_dir);
}

#[test]
fn backup_and_restore_roundtrip_preserves_document_relations() {
    use noteforge_lib::db::system;

    let root = std::env::temp_dir().join(format!("noteforge-backup-test-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let db_path = root.join("noteforge.db");
    let db = Database::open(&db_path).expect("open file db");
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("复变函数"))?;
        let now = repo::now_iso();
        for (id, title) in [("doc-a", "讲义"), ("doc-b", "习题")] {
            conn.execute(
                "INSERT INTO documents (id, course_id, title, file_path, file_type, page_count, created_at, updated_at)
                 VALUES (?1, ?2, ?3, '/tmp/x.pdf', 'pdf', 1, ?4, ?4)",
                rusqlite::params![id, course.id, title, now],
            )?;
        }
        conn.execute(
            "INSERT INTO document_relations (id, course_id, primary_doc_id, related_doc_id, relation_label, created_at, updated_at)
             VALUES ('rel-1', ?1, 'doc-a', 'doc-b', '参考教材', ?2, ?2)",
            rusqlite::params![course.id, now],
        )?;
        Ok(())
    })
    .unwrap();

    let backup = system::backup_database(&db).unwrap();
    let file_name = std::path::Path::new(&backup.path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap()
        .to_string();

    // Mutate the live DB after the backup: drop the relation and add an extra course.
    db.with_conn(|conn| {
        conn.execute("DELETE FROM document_relations", [])?;
        repo::create_course(conn, &course_input("恢复后应消失的课程"))?;
        Ok(())
    })
    .unwrap();

    let restored = system::restore_backup(&db, &file_name).unwrap();
    assert_eq!(restored.attachment_count, 0);
    assert_eq!(restored.schema_version, migrations::latest_version());
    db.with_conn(|conn| {
        let relations: i64 = conn.query_row(
            "SELECT COUNT(*) FROM document_relations WHERE id = 'rel-1' AND deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(relations, 1, "document_relations must be restored from the backup");
        let courses = repo::list_courses(conn)?;
        assert_eq!(courses.len(), 1);
        assert_eq!(courses[0].name, "复变函数");
        let orphans: i64 = conn.query_row(
            "SELECT COUNT(*) FROM document_relations r
               LEFT JOIN documents d ON d.id = r.primary_doc_id
               LEFT JOIN documents d2 ON d2.id = r.related_doc_id
              WHERE d.id IS NULL OR d2.id IS NULL",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(orphans, 0, "restore must not leave orphan document_relations rows");
        Ok(())
    })
    .unwrap();
    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn pending_migration_takes_snapshot_before_upgrading() {
    let root = std::env::temp_dir().join(format!("noteforge-premigrate-test-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let db_path = root.join("noteforge.db");
    {
        let db = Database::open(&db_path).unwrap();
        db.with_conn(|conn| {
            repo::create_course(conn, &course_input("迁移前课程"))?;
            Ok(())
        })
        .unwrap();
    }

    // Simulate a v1 database that is about to be upgraded to the latest schema.
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute("DELETE FROM schema_migrations WHERE version >= 2", [])
            .unwrap();
        conn.execute_batch(
            "DROP TABLE harness_tasks;
             DELETE FROM sync_changes WHERE entity_type = 'harness_task';
             DROP TABLE note_revisions;
             ALTER TABLE courses DROP COLUMN exam_date;",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 1i64).unwrap();
    }

    let db = Database::open(&db_path).unwrap();
    let (version, courses) = db
        .with_conn(|conn| {
            let version = migrations::current_version(conn)?;
            let courses = repo::list_courses(conn)?;
            Ok((version, courses))
        })
        .unwrap();
    assert_eq!(version, migrations::latest_version());
    assert_eq!(courses.len(), 1);
    assert_eq!(courses[0].name, "迁移前课程");

    let backups_dir = root.join("backups");
    let snapshots: Vec<String> = std::fs::read_dir(&backups_dir)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| name.starts_with("noteforge-backup-premigrate-"))
        .collect();
    assert_eq!(snapshots.len(), 1, "expected exactly one pre-migration snapshot");
    assert!(snapshots[0].starts_with(&format!(
        "noteforge-backup-premigrate-v1-to-v{}-",
        migrations::latest_version()
    )));

    // The snapshot must still be the old v1 schema with data intact.
    let snap = rusqlite::Connection::open(backups_dir.join(&snapshots[0])).unwrap();
    let snap_version: i64 = snap
        .query_row("SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(snap_version, 1);
    let exam_cols: i64 = snap
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('courses') WHERE name = 'exam_date'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(exam_cols, 0, "pre-migration snapshot must keep the v1 schema");
    let snap_courses: i64 = snap
        .query_row("SELECT COUNT(*) FROM courses", [], |r| r.get(0))
        .unwrap();
    assert_eq!(snap_courses, 1);

    drop(snap);
    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn sync_v2_v4_database_upgrades_to_latest_with_snapshot_and_data() {
    let root = std::env::temp_dir().join(format!("noteforge-v4-to-v5-test-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let db_path = root.join("noteforge.db");
    let note_id;
    {
        let db = Database::open(&db_path).unwrap();
        let (course, note) = db
            .with_conn(|conn| {
                let course = repo::create_course(conn, &course_input("v4 存量课程"))?;
                let note = repo::create_note(conn, &note_input(&course.id, "v4 存量笔记", "L1\nL2\nL3"))?;
                Ok((course, note))
            })
            .unwrap();
        note_id = note.id;
        assert_eq!(course.name, "v4 存量课程");
    }

    // Roll the file back to a v4-shaped database (without sync_peer_bases / deadlines).
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute("DELETE FROM schema_migrations WHERE version >= 5", []).unwrap();
        conn.execute_batch("DROP TABLE harness_tasks; DELETE FROM sync_changes WHERE entity_type = 'harness_task'; DELETE FROM sync_changes WHERE entity_type NOT IN ('course', 'note', 'flashcard', 'document', 'excerpt', 'annotation', 'review_log'); DROP TABLE sync_peer_bases; DROP TABLE deadlines;").unwrap();
        conn.pragma_update(None, "user_version", 4i64).unwrap();
    }

    let db = Database::open(&db_path).unwrap();
    let (version, table_exists, note_content) = db
        .with_conn(|conn| {
            let version = migrations::current_version(conn)?;
            let table_exists: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'sync_peer_bases'",
                [],
                |r| r.get(0),
            )?;
            let note = repo::get_note(conn, &note_id)?;
            Ok((version, table_exists, note.content_md))
        })
        .unwrap();
    assert_eq!(version, migrations::latest_version());
    assert_eq!(table_exists, 1, "v5 must create sync_peer_bases");
    assert_eq!(note_content, "L1\nL2\nL3");

    let backups_dir = root.join("backups");
    let snapshots: Vec<String> = std::fs::read_dir(&backups_dir)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| {
            name.starts_with(&format!(
                "noteforge-backup-premigrate-v4-to-v{}-",
                migrations::latest_version()
            ))
        })
        .collect();
    assert_eq!(snapshots.len(), 1, "expected one v4 -> latest pre-migration snapshot");
    let snap = rusqlite::Connection::open(backups_dir.join(&snapshots[0])).unwrap();
    let snap_v5_table: i64 = snap
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'sync_peer_bases'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(snap_v5_table, 0, "pre-migration snapshot must keep the v4 schema");

    drop(snap);
    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn note_revisions_snapshot_dedupe_and_restore_roundtrip() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("版本历史"))?;
        let note = repo::create_note(conn, &note_input(&course.id, "泰勒公式", "v1 内容"))?;

        let updated = repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note.id.clone(),
                title: None,
                content_md: Some("v2 内容".into()),
                note_type: None,
                tags: None,
            },
        )?;
        assert_eq!(updated.content_md, "v2 内容");

        // Saving identical content must not create another snapshot.
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note.id.clone(),
                title: None,
                content_md: Some("v2 内容".into()),
                note_type: None,
                tags: None,
            },
        )?;

        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note.id.clone(),
                title: None,
                content_md: Some("v3 内容".into()),
                note_type: None,
                tags: None,
            },
        )?;

        let revisions = history::list_note_revisions(conn, &note.id)?;
        assert_eq!(revisions.len(), 2, "expected snapshots for v1 and v2");
        let contents: Vec<&str> = revisions.iter().map(|r| r.content_md.as_str()).collect();
        assert!(contents.contains(&"v1 内容"));
        assert!(contents.contains(&"v2 内容"));

        let v1 = revisions
            .iter()
            .find(|r| r.content_md == "v1 内容")
            .expect("v1 revision");
        let restored = history::restore_note_revision(conn, &v1.id)?;
        assert_eq!(restored.content_md, "v1 内容");

        // Restoring snapshots the replaced v3 first so the restore itself is undoable.
        let after = history::list_note_revisions(conn, &note.id)?;
        assert_eq!(after.len(), 3);
        assert_eq!(after[0].source, "restore");
        assert_eq!(after[0].content_md, "v3 内容");
        Ok(())
    })
    .unwrap();
}

#[test]
fn recycle_bin_restore_purge_and_retention_roundtrip() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let c1 = repo::create_course(conn, &course_input("保留课程"))?;
        let c2 = repo::create_course(conn, &course_input("待删除课程"))?;
        let n1 = repo::create_note(conn, &note_input(&c1.id, "回收笔记", "正文"))?;
        let n2 = repo::create_note(conn, &note_input(&c2.id, "课程内笔记", "正文"))?;
        let f1 = flashcards::create_flashcard(
            conn,
            &CreateFlashcardInput {
                course_id: c1.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "正面".into(),
                back_md: "背面".into(),
                source_type: None,
                tags: None,
            },
        )?;

        repo::delete_note(conn, &n1.id)?;
        flashcards::delete_flashcard(conn, &f1.id)?;
        repo::delete_course(conn, &c2.id)?;

        let view = recycle::list_recycle_bin(conn)?;
        assert_eq!(view.retention_days, 30);
        assert!(view.items.iter().any(|i| i.kind == "course" && i.id == c2.id));
        assert!(view.items.iter().any(|i| i.kind == "note" && i.id == n1.id));
        assert!(view.items.iter().any(|i| i.kind == "flashcard" && i.id == f1.id));
        assert!(
            !view.items.iter().any(|i| i.id == n2.id),
            "notes cascaded by a deleted course stay hidden under that course"
        );

        // Restore a single note, then purge it for good.
        recycle::restore_item(conn, "note", &n1.id)?;
        assert_eq!(repo::get_note(conn, &n1.id)?.title, "回收笔记");
        repo::delete_note(conn, &n1.id)?;
        recycle::purge_item(conn, "note", &n1.id)?;
        assert!(matches!(repo::get_note(conn, &n1.id), Err(AppError::NotFound(_))));
        let rev_left: i64 = conn.query_row(
            "SELECT COUNT(*) FROM note_revisions WHERE note_id = ?1",
            rusqlite::params![n1.id],
            |r| r.get(0),
        )?;
        assert_eq!(rev_left, 0, "hard-deleting a note must cascade its revisions");

        // Restore the whole course (and its cascaded note), then purge it permanently.
        recycle::restore_item(conn, "course", &c2.id)?;
        assert_eq!(repo::get_note(conn, &n2.id)?.title, "课程内笔记");
        repo::delete_course(conn, &c2.id)?;
        recycle::purge_item(conn, "course", &c2.id)?;
        let courses = repo::list_courses(conn)?;
        assert_eq!(courses.len(), 1);
        let n2_left: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE id = ?1",
            rusqlite::params![n2.id],
            |r| r.get(0),
        )?;
        assert_eq!(n2_left, 0, "purging a course must cascade its notes");

        // Restored flashcard still works and retention settings validate range.
        recycle::restore_item(conn, "flashcard", &f1.id)?;
        let cards = flashcards::list_flashcards(conn, Some(&c1.id), false, None)?;
        assert_eq!(cards.len(), 1);
        assert_eq!(recycle::set_retention_days(conn, 7)?, 7);
        assert_eq!(recycle::get_retention_days(conn)?, 7);
        assert!(recycle::set_retention_days(conn, -1).is_err());

        // Expired soft-deleted notes are removed automatically when listing.
        let n3 = repo::create_note(conn, &note_input(&c1.id, "过期笔记", "正文"))?;
        repo::delete_note(conn, &n3.id)?;
        conn.execute(
            "UPDATE notes SET deleted_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1",
            rusqlite::params![n3.id],
        )?;
        let view = recycle::list_recycle_bin(conn)?;
        assert_eq!(view.retention_days, 7);
        assert!(!view.items.iter().any(|i| i.id == n3.id));
        let left: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE id = ?1",
            rusqlite::params![n3.id],
            |r| r.get(0),
        )?;
        assert_eq!(left, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn recycle_bin_lists_restores_purges_and_expires_excerpts() {
    use noteforge_lib::models::CreateExcerptInput;

    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("线性代数"))?;
        let doc = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: course.id.clone(),
                title: "同济线代".into(),
                file_path: "D:\\study\\linear.pdf".into(),
                file_type: Some("pdf".into()),
                page_count: Some(185),
            },
        )?;

        let exc = documents::create_excerpt(
            conn,
            &CreateExcerptInput {
                document_id: doc.id.clone(),
                page_number: Some(88),
                excerpt_type: Some("text".into()),
                content_text: "矩阵的秩是线性无关行向量的最大个数\n也就是非零子式的最高阶数".into(),
                image_path: None,
            },
        )?;
        documents::delete_excerpt(conn, &exc.id)?;

        // Listed with a single-line title and "课程 · 第 N 页" subtitle.
        let view = recycle::list_recycle_bin(conn)?;
        let item = view
            .items
            .iter()
            .find(|i| i.kind == "excerpt" && i.id == exc.id)
            .expect("NF-057: deleted excerpt must show up in the recycle bin");
        assert!(item.title.starts_with("矩阵的秩"), "title={}", item.title);
        assert!(!item.title.contains('\n'), "title must be single line: {}", item.title);
        assert!(item.subtitle.contains("线性代数"), "subtitle={}", item.subtitle);
        assert!(item.subtitle.contains("第 88 页"), "subtitle={}", item.subtitle);

        // Restore brings it back to the document's excerpt list.
        recycle::restore_item(conn, "excerpt", &exc.id)?;
        assert_eq!(documents::list_excerpts(conn, &doc.id)?.len(), 1);
        assert!(
            recycle::list_recycle_bin(conn)?.items.iter().all(|i| i.id != exc.id),
            "restored excerpt must leave the recycle bin"
        );

        // Delete again, then purge permanently.
        documents::delete_excerpt(conn, &exc.id)?;
        recycle::purge_item(conn, "excerpt", &exc.id)?;
        let left: i64 = conn.query_row(
            "SELECT COUNT(*) FROM excerpts WHERE id = ?1",
            rusqlite::params![exc.id],
            |r| r.get(0),
        )?;
        assert_eq!(left, 0, "purging an excerpt must remove the row");

        // Image-only excerpts fall back to a readable title.
        let img = documents::create_excerpt(
            conn,
            &CreateExcerptInput {
                document_id: doc.id.clone(),
                page_number: Some(3),
                excerpt_type: Some("image_crop".into()),
                content_text: "".into(),
                image_path: Some("crop.png".into()),
            },
        )?;
        documents::delete_excerpt(conn, &img.id)?;
        let view = recycle::list_recycle_bin(conn)?;
        let item = view
            .items
            .iter()
            .find(|i| i.id == img.id)
            .expect("image-only excerpt must be listed");
        assert!(item.title.contains("图片摘录"), "title={}", item.title);
        assert!(item.subtitle.contains("第 3 页"), "subtitle={}", item.subtitle);

        // Expired excerpts are purged automatically when the bin is listed.
        conn.execute(
            "UPDATE excerpts SET deleted_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1",
            rusqlite::params![img.id],
        )?;
        let view = recycle::list_recycle_bin(conn)?;
        assert!(!view.items.iter().any(|i| i.id == img.id));
        let left: i64 = conn.query_row(
            "SELECT COUNT(*) FROM excerpts WHERE id = ?1",
            rusqlite::params![img.id],
            |r| r.get(0),
        )?;
        assert_eq!(left, 0, "expired excerpt must be purged with the retention window");

        // Excerpts whose course is itself in the recycle bin stay hidden with it.
        let hidden = documents::create_excerpt(
            conn,
            &CreateExcerptInput {
                document_id: doc.id.clone(),
                page_number: Some(5),
                excerpt_type: Some("text".into()),
                content_text: "随课程一起隐藏的摘录".into(),
                image_path: None,
            },
        )?;
        documents::delete_excerpt(conn, &hidden.id)?;
        repo::delete_course(conn, &course.id)?;
        let view = recycle::list_recycle_bin(conn)?;
        assert!(
            !view.items.iter().any(|i| i.id == hidden.id),
            "excerpts under a deleted course must stay hidden under that course"
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn recycle_purge_cleans_library_and_native_ink_artifacts() {
    let db = Database::open_in_memory().unwrap();
    let root = std::env::temp_dir().join(format!("noteforge-purge-{}", Uuid::new_v4()));
    let library = root.join("library");
    let ink_dir = root.join("noteforge_ink");
    std::fs::create_dir_all(&library).unwrap();
    std::fs::create_dir_all(&ink_dir).unwrap();

    db.with_conn(|conn| {
        let c1 = repo::create_course(conn, &course_input("单文档清理"))?;
        let doc_path = library.join("single.pdf");
        std::fs::write(&doc_path, b"%PDF-1.4").unwrap();
        let d1 = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: c1.id.clone(),
                title: "单文档".into(),
                file_path: doc_path.to_string_lossy().into_owned(),
                file_type: Some("pdf".into()),
                page_count: Some(1),
            },
        )?;
        let ink1 = ink_dir.join(format!("{}_p1.json", d1.id));
        let ink2 = ink_dir.join(format!("{}_p2.json", d1.id));
        let unrelated = ink_dir.join("other-document_p1.json");
        std::fs::write(&ink1, b"{}").unwrap();
        std::fs::write(&ink2, b"{}").unwrap();
        std::fs::write(&unrelated, b"{}").unwrap();

        documents::delete_document(conn, &d1.id)?;
        recycle::purge_item_with_dir(conn, "document", &d1.id, Some(&root))?;
        assert!(!doc_path.exists(), "purged document library copy should be deleted");
        assert!(!ink1.exists() && !ink2.exists(), "native ink pages for the purged document should be deleted");
        assert!(unrelated.exists(), "unrelated document ink files must stay");

        let c2 = repo::create_course(conn, &course_input("整课清理"))?;
        let doc2_path = library.join("course-doc.pdf");
        std::fs::write(&doc2_path, b"%PDF-1.4").unwrap();
        let d2 = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: c2.id.clone(),
                title: "课程文档".into(),
                file_path: doc2_path.to_string_lossy().into_owned(),
                file_type: Some("pdf".into()),
                page_count: Some(1),
            },
        )?;
        let ink3 = ink_dir.join(format!("{}_p1.json", d2.id));
        std::fs::write(&ink3, b"{}").unwrap();
        let outside = root.join("outside-library.pdf");
        std::fs::write(&outside, b"keep").unwrap();
        let _d3 = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: c2.id.clone(),
                title: "外部路径".into(),
                file_path: outside.to_string_lossy().into_owned(),
                file_type: Some("pdf".into()),
                page_count: Some(1),
            },
        )?;

        repo::delete_course(conn, &c2.id)?;
        recycle::purge_item_with_dir(conn, "course", &c2.id, Some(&root))?;
        assert!(!doc2_path.exists(), "purging a course should delete its library files");
        assert!(!ink3.exists(), "purging a course should delete its documents' native ink files");
        assert!(outside.exists(), "files outside <data_dir>/library must never be deleted");
        Ok(())
    })
    .unwrap();
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn obsidian_export_anki_roundtrip_and_markdown_import_preview() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let c1 = repo::create_course(conn, &course_input("高等数学"))?;
        let c2 = repo::create_course(conn, &course_input("导入目的地"))?;
        repo::create_note(conn, &note_input(&c1.id, "导数定义", "极限定义"))?;
        repo::create_note(
            conn,
            &note_input(&c1.id, "泰勒公式/展开", "见 [[导数定义]]\n\n- 余项"),
        )?;

        let exported = transfer::export_workspace_obsidian(conn, Some(&c1.id))?;
        assert_eq!(exported.note_count, 2);
        assert_eq!(exported.course_count, 1);
        let taylor = exported
            .files
            .iter()
            .find(|f| f.path.contains("泰勒公式_展开"))
            .expect("sanitized path");
        assert!(taylor.path.starts_with("NoteForge/高等数学/"));
        assert!(taylor.content.starts_with("---\n"));
        assert!(taylor.content.contains("note_type: \"note\""));
        assert!(taylor.content.contains("[[导数定义]]"));
        assert!(taylor.content.contains("tags: [\"测试\"]"));

        // Markdown import: one new file, one duplicate title, one invalid (overlong title).
        let files = vec![
            ImportTextFile {
                name: "new.md".into(),
                content: "---\ntitle: 新导入笔记\ntags: [导入, 测试]\n---\n# 新导入笔记\n\n正文".into(),
            },
            ImportTextFile {
                name: "dup.md".into(),
                content: "# 新导入笔记\n重复内容".into(),
            },
            ImportTextFile {
                name: "bad.md".into(),
                content: format!("# {}\n正文", "长".repeat(220)),
            },
        ];
        let preview = transfer::preview_markdown_import(conn, &c2.id, &files)?;
        assert_eq!(
            (preview.new_count, preview.duplicate_count, preview.invalid_count),
            (1, 1, 1)
        );
        let report = transfer::import_markdown_files(conn, &c2.id, &files)?;
        assert_eq!((report.inserted, report.skipped, report.failed), (1, 1, 1));
        let imported = repo::list_notes(conn, Some(&c2.id), None)?;
        assert_eq!(imported.len(), 1);
        assert_eq!(imported[0].title, "新导入笔记");
        assert_eq!(imported[0].tags, vec!["导入", "测试"]);
        // A duplicate preview now reports the imported title as existing.
        let dup = transfer::preview_markdown_import(
            conn,
            &c2.id,
            &[ImportTextFile {
                name: "again.md".into(),
                content: "# 新导入笔记\n再来一次".into(),
            }],
        )?;
        assert_eq!(dup.duplicate_count, 1);

        // Anki CSV export -> import into another course -> re-import skipped as duplicates.
        flashcards::create_flashcard(
            conn,
            &CreateFlashcardInput {
                course_id: c1.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "极限, \"定义\"".into(),
                back_md: "第一行\n第二行".into(),
                source_type: None,
                tags: Some(vec!["高数".into()]),
            },
        )?;
        flashcards::create_flashcard(
            conn,
            &CreateFlashcardInput {
                course_id: c1.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "导数".into(),
                back_md: "变化率".into(),
                source_type: None,
                tags: None,
            },
        )?;
        let csv = transfer::export_flashcards_anki_csv(conn, Some(&c1.id))?;
        assert_eq!(csv.card_count, 2);
        assert!(csv.content.starts_with("#separator:Comma\n"));
        assert!(csv.content.contains("\"极限, \"\"定义\"\"\""));
        assert!(csv.content.contains("第一行<br>第二行"));

        let preview = transfer::preview_flashcard_import(conn, &c2.id, &csv.content)?;
        assert_eq!(preview.new_count, 2);
        let report = transfer::import_flashcards_text(conn, &c2.id, &csv.content)?;
        assert_eq!((report.inserted, report.skipped, report.failed), (2, 0, 0));
        let cards = flashcards::list_flashcards(conn, Some(&c2.id), false, None)?;
        assert_eq!(cards.len(), 2);
        assert!(cards.iter().any(|c| c.front_md == "极限, \"定义\"" && c.back_md == "第一行\n第二行"));
        let again = transfer::import_flashcards_text(conn, &c2.id, &csv.content)?;
        assert_eq!((again.inserted, again.skipped), (0, 2));

        // TSV with quoted multi-line cell also parses.
        let tsv = "正面\t背面\t#tag1 tag2\n\"多行\n正面\"\t\"带\"\"引号\"\"的背面\"\t#数学\n";
        let preview = transfer::preview_flashcard_import(conn, &c2.id, tsv)?;
        assert_eq!(preview.new_count, 2);
        let report = transfer::import_flashcards_text(conn, &c2.id, tsv)?;
        assert_eq!(report.inserted, 2);
        // Binary .apkg is rejected with a friendly message.
        assert!(transfer::import_flashcards_text(conn, &c2.id, "PK\u{3}\u{4}").is_err());
        Ok(())
    })
    .unwrap();
}

// ---------------------------------------------------------------------------
// v0.3.0 Sync engine 2.0 tests
// ---------------------------------------------------------------------------

#[test]
fn sync_v2_change_log_hlc_and_suppression() {
    let db = Database::open_in_memory().expect("open db");
    db.with_conn(|conn| {
        let device = sync_v2::device_id(conn)?;
        assert_eq!(device.len(), 32, "device_id should be a 16-byte hex id");

        let course = repo::create_course(conn, &course_input("同步测试课程"))?;
        let note = repo::create_note(conn, &note_input(&course.id, "同步笔记", "初始内容"))?;

        let count_changes = |conn: &rusqlite::Connection| -> AppResult<i64> {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM sync_changes WHERE entity_type IN ('note', 'course')",
                [],
                |r| r.get(0),
            )?)
        };
        let after_create = count_changes(conn)?;
        assert!(after_create >= 2, "create triggers must log changes");

        let (hlc1, seq1): (String, i64) = conn.query_row(
            "SELECT hlc, seq FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1 ORDER BY seq DESC LIMIT 1",
            rusqlite::params![note.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert!(hlc1.ends_with(&device));
        assert_eq!(hlc1.split('-').next().unwrap().len(), 20);

        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note.id.clone(),
                title: Some("同步笔记（改）".into()),
                content_md: Some("更新后的内容".into()),
                note_type: None,
                tags: None,
            },
        )?;
        let (hlc2, seq2): (String, i64) = conn.query_row(
            "SELECT hlc, seq FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1 ORDER BY seq DESC LIMIT 1",
            rusqlite::params![note.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert!(seq2 > seq1);
        assert!(hlc2 > hlc1, "HLC must increase monotonically: {hlc1} vs {hlc2}");

        // Importing a remote bundle must not generate local change-log entries.
        let before_import = count_changes(conn)?;
        let bundle = sync::export_sync_bundle(conn, None)?;
        sync::import_sync_bundle(conn, &bundle)?;
        assert_eq!(count_changes(conn)?, before_import, "import must be suppressed from change log");

        // Hard purge logs a 'purge' op and removes the entity's prior pending changes.
        repo::delete_note(conn, &note.id)?;
        recycle::purge_item(conn, "note", &note.id)?;
        let latest: (String, i64) = conn.query_row(
            "SELECT op, COUNT(*) FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1",
            rusqlite::params![note.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(latest.0, "purge");
        assert_eq!(latest.1, 1, "old pending changes for purged entity should be cleared");
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_feed_conflicts_resolution_tombstone_and_purge() {
    use std::time::Duration;
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");

    let mut course_id = String::new();
    let mut note1_id = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("并发测试课程"))?;
        course_id = course.id.clone();
        let note = repo::create_note(conn, &note_input(&course.id, "并发笔记一", "原始内容"))?;
        note1_id = note.id.clone();
        Ok(())
    })
    .unwrap();

    // A -> B initial sync
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r_b = b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None))
        .unwrap();
    assert_eq!(r_b.merge.notes_inserted, 1);
    assert_eq!(r_b.conflicts_detected, 0);
    b.with_conn(|conn| {
        let n = repo::get_note(conn, &note1_id)?;
        assert_eq!(n.content_md, "原始内容");
        Ok(())
    })
    .unwrap();

    // Both edit note1 concurrently.
    a.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note1_id.clone(),
                title: None,
                content_md: Some("A 端修改的内容".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    b.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note1_id.clone(),
                title: None,
                content_md: Some("B 端修改的内容".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();

    let feed_b = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r_a = a
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None))
        .unwrap();
    assert_eq!(r_a.conflicts_detected, 1, "concurrent content edits must produce a conflict");

    let conflicts = a.with_conn(|conn| sync_v2::list_conflicts(conn)).unwrap();
    assert_eq!(conflicts.len(), 1);
    assert_eq!(conflicts[0].entity_type, "note");
    assert_eq!(conflicts[0].entity_id, note1_id);
    assert!(conflicts[0].fields.iter().any(|f| f == "contentMd"));
    assert_eq!(conflicts[0].status, "open");

    // Resolve by keeping both: main note stays, losing version becomes a copy.
    let res = a
        .with_conn(|conn| sync_v2::resolve_conflict(conn, &conflicts[0].id, "both"))
        .unwrap();
    assert_eq!(res.status, "both");
    let copy_id = res.copy_note_id.expect("copy note id");
    a.with_conn(|conn| {
        let copy = repo::get_note(conn, &copy_id)?;
        assert!(copy.title.starts_with("冲突副本 · "));
        assert!(copy.content_md == "A 端修改的内容" || copy.content_md == "B 端修改的内容");
        let open = sync_v2::list_conflicts(conn)?;
        assert!(open.is_empty());
        Ok(())
    })
    .unwrap();

    // Second note round: resolve by taking remote snapshot explicitly.
    let mut note2_id = String::new();
    a.with_conn(|conn| {
        let note = repo::create_note(conn, &note_input(&course_id, "并发笔记二", "第二篇原始"))?;
        note2_id = note.id;
        Ok(())
    })
    .unwrap();
    let feed_a2 = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a2, None)).unwrap();
    a.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note2_id.clone(),
                title: None,
                content_md: Some("A2 本地版本".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    b.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note2_id.clone(),
                title: None,
                content_md: Some("B2 远端版本".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    let feed_b2 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r_a2 = a
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b2, None))
        .unwrap();
    assert_eq!(r_a2.conflicts_detected, 1);
    let conflicts2 = a.with_conn(|conn| sync_v2::list_conflicts(conn)).unwrap();
    assert_eq!(conflicts2.len(), 1);
    assert_eq!(conflicts2[0].entity_id, note2_id);
    a.with_conn(|conn| sync_v2::resolve_conflict(conn, &conflicts2[0].id, "remote"))
        .unwrap();
    a.with_conn(|conn| {
        let n = repo::get_note(conn, &note2_id)?;
        assert_eq!(n.content_md, "B2 远端版本");
        Ok(())
    })
    .unwrap();

    // Tombstone propagation: B deletes note1, A must see the soft delete.
    std::thread::sleep(Duration::from_millis(8));
    b.with_conn(|conn| repo::delete_note(conn, &note1_id)).unwrap();
    let feed_b3 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b3, None)).unwrap();
    a.with_conn(|conn| {
        let deleted: Option<String> = conn.query_row(
            "SELECT deleted_at FROM notes WHERE id = ?1",
            rusqlite::params![note1_id],
            |r| r.get(0),
        )?;
        assert!(deleted.is_some(), "soft-delete tombstone must propagate");
        Ok(())
    })
    .unwrap();

    // Hard purge propagation: A purges note2, B must lose the row entirely.
    a.with_conn(|conn| {
        repo::delete_note(conn, &note2_id)?;
        recycle::purge_item(conn, "note", &note2_id)?;
        Ok(())
    })
    .unwrap();
    let feed_a3 = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r_b3 = b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a3, None))
        .unwrap();
    assert!(r_b3.purged >= 1, "purge should remove local row on peer");
    b.with_conn(|conn| {
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE id = ?1",
            rusqlite::params![note2_id],
            |r| r.get(0),
        )?;
        assert_eq!(count, 0, "purged note must not remain on peer");
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_attachments_sha256_and_integrity() {
    use std::fs;
    let db = Database::open_in_memory().expect("open db");
    let dir = std::env::temp_dir().join(format!("nf-sync-v2-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let library_dir = dir.join("library");
    fs::create_dir_all(&library_dir).unwrap();
    let doc_path = library_dir.join("hello.txt");
    fs::write(&doc_path, b"abc").unwrap();

    assert_eq!(
        sync_v2::sha256_bytes(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );

    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("附件课程"))?;
        conn.execute(
            "INSERT INTO documents (id, course_id, title, file_type, file_path, page_count, created_at, updated_at)
             VALUES ('doc-sha-1', ?1, '附件一', 'other', ?2, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
            rusqlite::params![course.id, doc_path.to_string_lossy().to_string()],
        )?;
        let hashed = sync_v2::refresh_local_attachment_hashes(conn)?;
        assert_eq!(hashed, 1);
        let stored_hash: Option<String> = conn.query_row(
            "SELECT file_hash FROM documents WHERE id = 'doc-sha-1'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(stored_hash.as_deref(), Some("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
        let uploads = sync_v2::upload_candidates(conn)?;
        assert_eq!(uploads.len(), 1);
        assert_eq!(uploads[0].bytes, 3);

        let report = sync_v2::verify_integrity(conn, &library_dir)?;
        assert!(report.integrity_ok);
        assert!(report.fts_ok);
        assert_eq!(report.attachments_checked, 1);
        assert_eq!(report.attachments_missing, 0);
        assert_eq!(report.attachments_corrupted, 0);

        let rebuilt = sync_v2::rebuild_search_index(conn)?;
        assert_eq!(rebuilt, 0);
        Ok(())
    })
    .unwrap();

    // Corrupting the file on disk must be detected by the integrity check.
    fs::write(&doc_path, b"tampered").unwrap();
    db.with_conn(|conn| {
        let report = sync_v2::verify_integrity(conn, &library_dir)?;
        assert_eq!(report.attachments_corrupted, 1, "checksum mismatch must be reported");
        Ok(())
    })
    .unwrap();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn sync_v2_status_and_ten_thousand_notes_feed_roundtrip() {
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let course_id = a
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("万条笔记课程"))?;
            conn.execute_batch("SAVEPOINT bulk_notes")?;
            let mut stmt = conn.prepare(
                "INSERT INTO notes (id, course_id, title, content_md, note_type, tags)
                 VALUES (?1, ?2, ?3, ?4, 'note', '[]')",
            )?;
            for i in 0..10_000 {
                stmt.execute(rusqlite::params![
                    format!("bulk-note-{i:05}"),
                    course.id,
                    format!("批量笔记 {i}"),
                    format!("这是第 {i} 篇批量导入的笔记内容，用于验证一万条规模同步。")
                ])?;
            }
            drop(stmt);
            conn.execute_batch("RELEASE bulk_notes")?;
            Ok(course.id)
        })
        .unwrap();

    let feed = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    assert!(feed.changes.len() >= 10_000, "compacted feed should include every note");
    let report = b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed, None))
        .unwrap();
    assert_eq!(report.merge.notes_inserted, 10_000);
    b.with_conn(|conn| {
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE course_id = ?1 AND deleted_at IS NULL",
            rusqlite::params![course_id],
            |r| r.get(0),
        )?;
        assert_eq!(count, 10_000);

        // Second import of the same feed is a no-op thanks to the per-peer cursor.
        let again = sync_v2::import_sync_feed(conn, &feed, None)?;
        assert_eq!(again.merge.notes_inserted, 0);
        assert_eq!(again.applied_changes, 0);
        Ok(())
    })
    .unwrap();

    // Status view: pending changes tracked, peer cursor recorded.
    a.with_conn(|conn| {
        let status = sync_v2::sync_status(conn)?;
        assert_eq!(status.device_id.len(), 32);
        assert!((status.pending_changes as usize) >= feed.changes.len());
        assert_eq!(status.open_conflicts, 0);
        assert!(status.peers.is_empty());
        Ok(())
    })
    .unwrap();
    b.with_conn(|conn| {
        let status = sync_v2::sync_status(conn)?;
        assert_eq!(status.peers.len(), 1);
        assert_eq!(status.peers[0].last_seq, feed.latest_seq);
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_change_log_compaction_keeps_latest_and_tombstones() {
    let db = Database::open_in_memory().expect("open db");
    let mut note_id = String::new();
    let mut purged_id = String::new();
    db.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("GC 课程"))?;
        let n = repo::create_note(conn, &note_input(&course.id, "GC 笔记", "v1"))?;
        note_id = n.id.clone();
        for text in ["v2", "v3", "v4"] {
            repo::update_note(
                conn,
                &UpdateNoteInput {
                    id: note_id.clone(),
                    title: Some("GC 笔记".into()),
                    content_md: Some(text.into()),
                    note_type: None,
                    tags: None,
                },
            )?;
        }
        let doomed = repo::create_note(conn, &note_input(&course.id, "待删", "x"))?;
        purged_id = doomed.id.clone();
        repo::delete_note(conn, &purged_id)?;
        recycle::purge_item(conn, "note", &purged_id)?;

        let before_note: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1",
            rusqlite::params![note_id],
            |r| r.get(0),
        )?;
        assert!(before_note >= 4, "edits should accumulate change-log rows");
        let (latest_hlc_before, latest_seq_before): (String, i64) = conn.query_row(
            "SELECT hlc, seq FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1 ORDER BY seq DESC LIMIT 1",
            rusqlite::params![note_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let feed_before = sync_v2::export_sync_feed(conn)?;

        let removed = sync_v2::compact_sync_changes(conn)?;
        assert!(removed >= 3, "old upserts are compacted");
        let remaining: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1",
            rusqlite::params![note_id],
            |r| r.get(0),
        )?;
        assert_eq!(remaining, 1);
        let (latest_hlc_after, latest_seq_after): (String, i64) = conn.query_row(
            "SELECT hlc, seq FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1 ORDER BY seq DESC LIMIT 1",
            rusqlite::params![note_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(latest_hlc_after, latest_hlc_before);
        assert_eq!(latest_seq_after, latest_seq_before);
        let purge_rows: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1 AND op = 'purge'",
            rusqlite::params![purged_id],
            |r| r.get(0),
        )?;
        assert_eq!(purge_rows, 1, "purge tombstone must survive compaction");

        let feed_after = sync_v2::export_sync_feed(conn)?;
        assert_eq!(feed_after.latest_seq, feed_before.latest_seq);
        assert_eq!(feed_after.changes.len(), feed_before.changes.len());
        assert_eq!(feed_after.bundle.notes.len(), feed_before.bundle.notes.len());

        // AUTOINCREMENT keeps new changes above the pre-compaction max seq.
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note_id.clone(),
                title: Some("GC 笔记".into()),
                content_md: Some("v5".into()),
                note_type: None,
                tags: None,
            },
        )?;
        let new_seq: i64 = conn.query_row(
            "SELECT seq FROM sync_changes WHERE entity_type = 'note' AND entity_id = ?1 ORDER BY seq DESC LIMIT 1",
            rusqlite::params![note_id],
            |r| r.get(0),
        )?;
        assert!(new_seq > latest_seq_before, "compaction must not reuse old seq numbers");
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_note_line_level_three_way_merge_and_partial_conflict() {
    use std::time::Duration;
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");

    let base_text = "L1\nL2\nL3\nL4\nL5\nL6\nL7\n";
    let shared_text = "A-L1\nL2\nL3\nL4\nL5\nL6\nB-L7\n";
    let mut note_id = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("行级合并课程"))?;
        let note = repo::create_note(conn, &note_input(&course.id, "行级合并笔记", base_text))?;
        note_id = note.id;
        Ok(())
    })
    .unwrap();

    // Establish shared baseline in both directions.
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();
    let feed_b = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None)).unwrap();

    // Round 1: A edits line 1, B edits line 7 -> disjoint hunks merge with zero conflicts.
    a.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note_id.clone(),
                title: Some("行级合并笔记".into()),
                content_md: Some("A-L1\nL2\nL3\nL4\nL5\nL6\nL7\n".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    std::thread::sleep(Duration::from_millis(15));
    b.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note_id.clone(),
                title: Some("行级合并笔记".into()),
                content_md: Some("L1\nL2\nL3\nL4\nL5\nL6\nB-L7\n".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    let feed_b2 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let ra = a
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b2, None))
        .unwrap();
    assert_eq!(ra.conflicts_detected, 0, "disjoint line edits should not conflict");
    assert_eq!(ra.auto_merged_fields, 1, "contentMd should count as one auto-merged field");
    a.with_conn(|conn| {
        let n = repo::get_note(conn, &note_id)?;
        assert_eq!(n.content_md, shared_text);
        assert!(sync_v2::list_conflicts(conn)?.is_empty());
        Ok(())
    })
    .unwrap();

    // Bring B up to the shared post-merge state before the overlapping round.
    let feed_a_shared = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a_shared, None)).unwrap();
    std::thread::sleep(Duration::from_millis(15));

    // Round 2: both edit line 4 differently (overlapping hunk -> conflict), while
    // B also edits line 6 (separate hunk -> should still merge automatically).
    a.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note_id.clone(),
                title: Some("行级合并笔记".into()),
                content_md: Some("A-L1\nL2\nL3\nA-L4\nL5\nL6\nB-L7\n".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    std::thread::sleep(Duration::from_millis(15));
    b.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note_id.clone(),
                title: Some("行级合并笔记".into()),
                content_md: Some("A-L1\nL2\nL3\nB-L4\nL5\nB-L6\nB-L7\n".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    let feed_b3 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let ra2 = a
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b3, None))
        .unwrap();
    assert_eq!(ra2.conflicts_detected, 1);
    a.with_conn(|conn| {
        let n = repo::get_note(conn, &note_id)?;
        assert_eq!(
            n.content_md, "A-L1\nL2\nL3\nB-L4\nL5\nB-L6\nB-L7\n",
            "non-conflicting line 6 merges even when line 4 conflicts (LWW remote wins line 4)"
        );
        let conflicts = sync_v2::list_conflicts(conn)?;
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].fields, vec!["contentMd".to_string()]);
        assert_eq!(
            conflicts[0].local_snapshot["contentMd"],
            "A-L1\nL2\nL3\nA-L4\nL5\nB-L6\nB-L7\n",
            "local choice keeps auto-merged line 6 from remote"
        );
        assert_eq!(
            conflicts[0].remote_snapshot["contentMd"],
            "A-L1\nL2\nL3\nB-L4\nL5\nB-L6\nB-L7\n"
        );
        sync_v2::resolve_conflict(conn, &conflicts[0].id, "local")?;
        let resolved = repo::get_note(conn, &note_id)?;
        assert_eq!(resolved.content_md, "A-L1\nL2\nL3\nA-L4\nL5\nB-L6\nB-L7\n");
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_field_level_auto_merge_and_narrow_conflict() {
    use std::time::Duration;
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");

    let mut note1_id = String::new();
    let mut note2_id = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("字段合并课程"))?;
        let n1 = repo::create_note(conn, &note_input(&course.id, "原标题", "原始正文"))?;
        let n2 = repo::create_note(conn, &note_input(&course.id, "第二原标题", "第二原始正文"))?;
        note1_id = n1.id.clone();
        note2_id = n2.id.clone();
        Ok(())
    })
    .unwrap();

    // Establish a shared baseline in both directions (A -> B then B -> A relay).
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let rb = b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None))
        .unwrap();
    assert_eq!(rb.conflicts_detected, 0);
    let feed_b = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let ra = a
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None))
        .unwrap();
    assert_eq!(ra.conflicts_detected, 0);

    // Note 1: A edits title only; B edits content only -> both should survive.
    // Note 2: A edits title+content; B edits content only -> title auto-merges,
    // only content becomes a conflict.
    a.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note1_id.clone(),
                title: Some("A 端新标题".into()),
                content_md: Some("原始正文".into()),
                note_type: None,
                tags: None,
            },
        )?;
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note2_id.clone(),
                title: Some("A 端第二标题".into()),
                content_md: Some("A 端第二正文".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();
    std::thread::sleep(Duration::from_millis(15));
    b.with_conn(|conn| {
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note1_id.clone(),
                title: Some("原标题".into()),
                content_md: Some("B 端新正文".into()),
                note_type: None,
                tags: None,
            },
        )?;
        repo::update_note(
            conn,
            &UpdateNoteInput {
                id: note2_id.clone(),
                title: Some("第二原标题".into()),
                content_md: Some("B 端第二正文".into()),
                note_type: None,
                tags: None,
            },
        )?;
        Ok(())
    })
    .unwrap();

    let feed_b2 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let ra2 = a
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b2, None))
        .unwrap();
    assert_eq!(ra2.auto_merged_fields, 1, "note1 content merges from remote; note2 title stays local");
    assert_eq!(ra2.conflicts_detected, 1, "only note2 content conflicts");

    a.with_conn(|conn| {
        let n1 = repo::get_note(conn, &note1_id)?;
        assert_eq!(n1.title, "A 端新标题");
        assert_eq!(n1.content_md, "B 端新正文");
        let n2 = repo::get_note(conn, &note2_id)?;
        assert_eq!(n2.title, "A 端第二标题", "non-conflicting title must be preserved");
        assert_eq!(n2.content_md, "B 端第二正文", "conflicting field follows LWW until resolved");
        let conflicts = sync_v2::list_conflicts(conn)?;
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].entity_id, note2_id);
        assert_eq!(conflicts[0].fields, vec!["contentMd".to_string()]);
        let local = &conflicts[0].local_snapshot;
        let remote = &conflicts[0].remote_snapshot;
        assert_eq!(local["title"], "A 端第二标题");
        assert_eq!(remote["title"], "A 端第二标题", "both choices keep the auto-merged title");
        assert_eq!(local["contentMd"], "A 端第二正文");
        assert_eq!(remote["contentMd"], "B 端第二正文");
        Ok(())
    })
    .unwrap();

    // Resolving the remaining conflict keeps the auto-merged field in both choices.
    a.with_conn(|conn| {
        let conflicts = sync_v2::list_conflicts(conn)?;
        sync_v2::resolve_conflict(conn, &conflicts[0].id, "local")?;
        let n2 = repo::get_note(conn, &note2_id)?;
        assert_eq!(n2.title, "A 端第二标题");
        assert_eq!(n2.content_md, "A 端第二正文");
        Ok(())
    })
    .unwrap();

    // A's merged note1 must propagate back to B cleanly; B only re-confirms the
    // still-diverged note2 content that A resolved locally.
    let feed_a2 = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let rb2 = b
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a2, None))
        .unwrap();
    assert_eq!(rb2.conflicts_detected, 1);
    b.with_conn(|conn| {
        let n1 = repo::get_note(conn, &note1_id)?;
        assert_eq!(n1.title, "A 端新标题");
        assert_eq!(n1.content_md, "B 端新正文");
        let conflicts = sync_v2::list_conflicts(conn)?;
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].entity_id, note2_id);
        assert_eq!(conflicts[0].fields, vec!["contentMd".to_string()]);
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_third_device_bootstraps_through_relay_without_echo() {
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let c = Database::open_in_memory().expect("open C");

    let mut note_id = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("中继课程"))?;
        let note = repo::create_note(conn, &note_input(&course.id, "中继笔记", "只存在于 A 的内容"))?;
        note_id = note.id;
        Ok(())
    })
    .unwrap();

    // A -> B
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();

    // B's feed relays what it learned, so C can bootstrap from B alone.
    let feed_b = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    assert!(
        feed_b.changes.iter().any(|ch| ch.entity_type == "note" && ch.entity_id == note_id && ch.op == "upsert"),
        "B must relay imported entities in its own feed"
    );
    let report_c = c.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None)).unwrap();
    assert_eq!(report_c.merge.notes_inserted, 1);
    c.with_conn(|conn| {
        let n = repo::get_note(conn, &note_id)?;
        assert_eq!(n.content_md, "只存在于 A 的内容");
        Ok(())
    })
    .unwrap();

    // A re-imports B's relayed feed: no conflict, no new change-log entries (no echo).
    let before_changes: i64 = a
        .with_conn(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    let report_a = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None)).unwrap();
    assert_eq!(report_a.conflicts_detected, 0);
    let after_changes: i64 = a
        .with_conn(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    assert_eq!(after_changes, before_changes, "relayed data must not echo back as new local changes");
    assert_eq!(a.with_conn(|conn| sync_v2::list_conflicts(conn)).unwrap().len(), 0);
}

#[test]
fn lan_sync_hub_serves_and_merges_bundles_and_library_files() {
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpListener, TcpStream};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use noteforge_lib::lan_sync;

    fn http_call_with(
        addr: SocketAddr,
        method: &str,
        path: &str,
        body: &[u8],
        headers: &[(&str, &str)],
    ) -> (u16, Vec<u8>) {
        let mut stream = TcpStream::connect(addr).expect("connect lan hub");
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut head = format!(
            "{} {} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Length: {}\r\n",
            method,
            path,
            body.len()
        );
        for (name, value) in headers {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).unwrap();
        stream.write_all(body).unwrap();
        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();
        let split = response
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .expect("response header separator");
        let head = String::from_utf8_lossy(&response[..split]);
        let status = head
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u16>().ok())
            .expect("HTTP status");
        (status, response[split + 4..].to_vec())
    }

    fn http_call(addr: SocketAddr, method: &str, path: &str, body: &[u8]) -> (u16, Vec<u8>) {
        http_call_with(addr, method, path, body, &[])
    }

    let root = std::env::temp_dir().join(format!("nf-lan-test-{}", Uuid::new_v4()));
    let pc_dir = root.join("pc");
    let tablet_dir = root.join("tablet");
    std::fs::create_dir_all(pc_dir.join("library")).unwrap();
    std::fs::create_dir_all(tablet_dir.join("library")).unwrap();

    let pc_db = Arc::new(Database::open(&pc_dir.join("noteforge.db")).unwrap());
    let pc_course_id = pc_db
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("电脑端课程"))?;
            repo::create_note(conn, &note_input(&course.id, "电脑端笔记", "来自电脑"))?;
            Ok(course.id)
        })
        .unwrap();
    assert!(!pc_course_id.is_empty());
    std::fs::write(pc_dir.join("library").join("pc.pdf"), b"PC-PDF-DATA").unwrap();

    let tablet_db = Database::open(&tablet_dir.join("noteforge.db")).unwrap();
    let tablet_bundle = tablet_db
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("平板课程"))?;
            repo::create_note(conn, &note_input(&course.id, "平板笔记", "来自平板"))?;
            let doc_path = tablet_dir.join("library").join("tablet.pdf");
            std::fs::write(&doc_path, b"TABLET-PDF").unwrap();
            documents::create_document(
                conn,
                &CreateDocumentInput {
                    course_id: course.id.clone(),
                    title: "平板教材".into(),
                    file_path: doc_path.display().to_string(),
                    file_type: Some("pdf".into()),
                    page_count: Some(1),
                },
            )?;
            sync::export_sync_bundle(conn, None)
        })
        .unwrap();

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let imported = Arc::new(Mutex::new(Vec::new()));
    let imported_for_cb = Arc::clone(&imported);
    let server = lan_sync::spawn_server(
        listener,
        Arc::clone(&pc_db),
        pc_dir.clone(),
        Arc::new(move |report| imported_for_cb.lock().unwrap().push(report)),
        "482915".to_string(),
    );
    let code = server.pairing_code.clone();
    assert_eq!(code.len(), 6);
    let header = [("X-NoteForge-Pairing", code.as_str())];
    use base64::Engine as _;
    let basic_user = base64::engine::general_purpose::STANDARD.encode(format!("tablet:{code}"));
    let basic = [("Authorization", format!("Basic {basic_user}"))];
    let basic_headers: Vec<(&str, &str)> = basic.iter().map(|(k, v)| (*k, v.as_str())).collect();

    // 健康检查无需配对码；所有 /noteforge/* 数据端点没有配对码必须 401。
    let (health_code, health_body) = http_call(addr, "GET", "/health", b"");
    assert_eq!(health_code, 200);
    let health_text = String::from_utf8_lossy(&health_body);
    assert!(health_text.contains("NoteForge"));
    assert!(health_text.contains("pairingRequired"));

    let (unauth_bundle, _) = http_call(addr, "GET", "/noteforge/sync-bundle.json", b"");
    assert_eq!(unauth_bundle, 401, "bundle export must require the pairing code");
    let (unauth_put, _) = http_call(addr, "PUT", "/noteforge/sync-bundle.json", b"{}");
    assert_eq!(unauth_put, 401, "bundle import must require the pairing code");
    let (unauth_file, _) = http_call(addr, "GET", "/noteforge/library/pc.pdf", b"");
    assert_eq!(unauth_file, 401, "library files must require the pairing code");
    let (wrong_code, _) = http_call_with(
        addr,
        "GET",
        "/noteforge/sync-bundle.json",
        b"",
        &[("X-NoteForge-Pairing", "000000")],
    );
    assert_eq!(wrong_code, 401, "a wrong pairing code must be rejected");
    assert!(imported.lock().unwrap().is_empty(), "unauthorized PUT must not import anything");

    let (bundle_code, bundle_body) =
        http_call_with(addr, "GET", "/noteforge/sync-bundle.json", b"", &header);
    assert_eq!(bundle_code, 200);
    let pc_bundle: noteforge_lib::models::SyncBundle = serde_json::from_slice(&bundle_body).unwrap();
    assert!(pc_bundle.notes.iter().any(|note| note.title == "电脑端笔记"));

    // 安卓原生桥用 HTTP Basic 的密码部分携带配对码，同样放行。
    let (basic_code, _) = http_call_with(addr, "GET", "/noteforge/ink/_index.json", b"", &basic_headers);
    assert_eq!(basic_code, 200);

    let (head_code, _) = http_call_with(addr, "HEAD", "/noteforge/library/pc.pdf", b"", &header);
    assert_eq!(head_code, 200);
    let (file_code, file_body) =
        http_call_with(addr, "GET", "/noteforge/library/pc.pdf", b"", &header);
    assert_eq!(file_code, 200);
    assert_eq!(file_body, b"PC-PDF-DATA");

    let (put_file_code, _) = http_call_with(
        addr,
        "PUT",
        "/noteforge/library/tablet.pdf",
        b"TABLET-PDF",
        &header,
    );
    assert_eq!(put_file_code, 201);
    assert_eq!(std::fs::read(pc_dir.join("library").join("tablet.pdf")).unwrap(), b"TABLET-PDF");

    let tablet_json = serde_json::to_vec(&tablet_bundle).unwrap();
    let (put_bundle_code, _) =
        http_call_with(addr, "PUT", "/noteforge/sync-bundle.json", &tablet_json, &header);
    assert_eq!(put_bundle_code, 200);
    assert_eq!(imported.lock().unwrap().len(), 1);
    pc_db
        .with_conn(|conn| {
            let count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM notes WHERE title = '平板笔记' AND deleted_at IS NULL",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(count, 1);
            let doc_path: String = conn.query_row(
                "SELECT file_path FROM documents WHERE title = '平板教材' AND deleted_at IS NULL",
                [],
                |row| row.get(0),
            )?;
            let expected = pc_dir.join("library").join("tablet.pdf");
            assert_eq!(std::path::Path::new(&doc_path), expected.as_path());
            // A full-bundle push already delivered every local change, so the sync
            // center must not keep claiming "N pending / never synced" afterwards.
            let status = sync_v2::sync_status(conn)?;
            assert_eq!(
                status.pending_changes, 0,
                "full-bundle push must clear the pending counter"
            );
            assert!(
                status.last_sync_at.is_some(),
                "full-bundle push must stamp the last sync time"
            );
            Ok(())
        })
        .unwrap();

    let (put_again_code, _) =
        http_call_with(addr, "PUT", "/noteforge/sync-bundle.json", &tablet_json, &header);
    assert_eq!(put_again_code, 200);
    assert_eq!(imported.lock().unwrap().len(), 1);

    let (traversal_code, _) = http_call_with(
        addr,
        "GET",
        "/noteforge/library/..%2Fsecret.txt",
        b"",
        &header,
    );
    assert_eq!(traversal_code, 400);

    // 连续猜错 5 次后该地址被锁定：即使随后拿到正确配对码也先返回 429，
    // 避免脚本用并发连接把 100 万种 6 位组合试完。
    let mut statuses = Vec::new();
    for _ in 0..5 {
        let (status, _) = http_call_with(
            addr,
            "GET",
            "/noteforge/sync-bundle.json",
            b"",
            &[("X-NoteForge-Pairing", "111111")],
        );
        statuses.push(status);
    }
    assert_eq!(&statuses[..4], &[401, 401, 401, 401]);
    assert_eq!(statuses[4], 429, "the 5th wrong code must trip the lockout");
    let (locked_with_right_code, _) =
        http_call_with(addr, "GET", "/noteforge/sync-bundle.json", b"", &header);
    assert_eq!(locked_with_right_code, 429, "lockout applies even with the correct code");

    // 停止服务后监听端口必须立即关闭（设置卡上的「停止服务」）。
    server.shutdown();
    assert!(
        TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_err(),
        "LAN hub must stop listening after shutdown"
    );

    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn sync_export_handles_null_excerpt_content_text() {
    use noteforge_lib::db::{documents, sync};
    use noteforge_lib::models::CreateDocumentInput;

    let db = Database::open_in_memory().unwrap();
    let bundle = db
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("含图片摘录"))?;
            let doc = documents::create_document(
                conn,
                &CreateDocumentInput {
                    course_id: course.id.clone(),
                    title: "讲义".into(),
                    file_path: "D:\\study\\notes.pdf".into(),
                    file_type: Some("pdf".into()),
                    page_count: Some(1),
                },
            )?;
            conn.execute(
                "INSERT INTO excerpts (id, document_id, page_number, excerpt_type, content_text, crop_image_path, rect_json)
                 VALUES ('ex-null-text', ?1, 1, 'image_crop', NULL, 'crop.png', '{}')",
                rusqlite::params![doc.id],
            )?;
            sync::export_sync_bundle(conn, None)
        })
        .unwrap();
    let row = bundle
        .excerpts
        .iter()
        .find(|ex| ex.id == "ex-null-text")
        .expect("null-content excerpt exported");
    assert_eq!(row.content_text, "");
}

/// Android pushes one whole bundle through the native bridge, so the JS side calls
/// `mark_sync_feed_uploaded` afterwards. That must clear the pending counter and
/// stamp the last-sync time, otherwise 同步中心 keeps saying "N pending / never synced"
/// right under a "全量同步完成" toast.
#[test]
fn mark_feed_uploaded_clears_pending_after_full_bundle_push() {
    use noteforge_lib::db::sync_v2;

    let db = Database::open_in_memory().unwrap();
    let before = db
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("平板课程"))?;
            repo::create_note(conn, &note_input(&course.id, "平板笔记", "整包推送前的本地改动"))?;
            sync_v2::sync_status(conn)
        })
        .unwrap();
    assert!(
        before.pending_changes > 0,
        "local edits must show up as pending before the push"
    );
    assert!(before.last_sync_at.is_none(), "fresh database has never synced");

    let after = db
        .with_conn(|conn| {
            let latest_seq: i64 =
                conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |row| {
                    row.get(0)
                })?;
            sync_v2::mark_feed_uploaded(conn, latest_seq)?;
            sync_v2::sync_status(conn)
        })
        .unwrap();
    assert_eq!(
        after.pending_changes, 0,
        "a successful full-bundle push must leave nothing pending"
    );
    assert!(
        after.last_sync_at.is_some(),
        "a successful full-bundle push must stamp the last sync time"
    );
    assert!(after.last_feed_seq >= before.pending_changes as i64);
}

#[test]
fn search_workspace_covers_flashcards_excerpts_documents_and_annotations() {
    use noteforge_lib::models::{CreateAnnotationInput, CreateExcerptInput};

    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let math = repo::create_course(conn, &course_input("高等数学"))?;
        let ds = repo::create_course(conn, &course_input("数据结构"))?;
        let doc = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: math.id.clone(),
                title: "泰勒公式讲义".into(),
                file_path: "D:\\study\\taylor.pdf".into(),
                file_type: Some("pdf".into()),
                page_count: Some(20),
            },
        )?;
        documents::create_excerpt(
            conn,
            &CreateExcerptInput {
                document_id: doc.id.clone(),
                page_number: Some(4),
                excerpt_type: Some("text".into()),
                content_text: "佩亚诺余项与拉格朗日余项".into(),
                image_path: None,
            },
        )?;
        documents::create_annotation(
            conn,
            &CreateAnnotationInput {
                document_id: doc.id.clone(),
                page_number: 5,
                anno_type: Some("note".into()),
                color: Some("#142238".into()),
                geometry_json: r#"{"points":[[0.1,0.2]],"width":2}"#.into(),
                comment: Some("这里期末必考".into()),
            },
        )?;
        flashcards::create_flashcard(
            conn,
            &CreateFlashcardInput {
                course_id: math.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "泰勒公式的拉格朗日余项怎么写？".into(),
                back_md: "f^(n+1)(ξ)/(n+1)! · (x-x0)^(n+1)".into(),
                source_type: Some("manual".into()),
                tags: None,
            },
        )?;

        // 跨类型命中：文档标题 + 闪卡正面/背面 + 摘录正文 + 批注评论。
        let hits = repo::search_workspace(conn, "拉格朗日", None, Some(20))?;
        let kinds: Vec<&str> = hits.iter().map(|h| h.kind.as_str()).collect();
        assert!(kinds.contains(&"flashcard"), "flashcard hit missing: {kinds:?}");
        assert!(kinds.contains(&"excerpt"), "excerpt hit missing: {kinds:?}");

        let doc_hits = repo::search_workspace(conn, "泰勒公式", None, Some(20))?;
        assert!(doc_hits.iter().any(|h| h.kind == "document" && h.id == doc.id));
        assert!(doc_hits.iter().all(|h| !h.course_name.is_empty()));

        let anno_hits = repo::search_workspace(conn, "期末必考", None, Some(20))?;
        assert_eq!(anno_hits.len(), 1);
        assert_eq!(anno_hits[0].kind, "annotation");
        assert_eq!(anno_hits[0].page_number, Some(5));
        assert_eq!(anno_hits[0].document_id.as_deref(), Some(doc.id.as_str()));

        // 课程范围过滤：泰勒公式只在高数里。
        assert!(repo::search_workspace(conn, "泰勒公式", Some(&ds.id), Some(20))?.is_empty());
        assert!(!repo::search_workspace(conn, "泰勒公式", Some(&math.id), Some(20))?.is_empty());
        // 空查询不返回任何东西。
        assert!(repo::search_workspace(conn, "   ", None, None)?.is_empty());
        Ok(())
    })
    .expect("search_workspace test");
}


#[test]
fn deadline_crud_ordering_filter_and_validation() {
    let db = Database::open_in_memory().expect("open in-memory db");
    db.with_conn(|conn| {
        let c1 = repo::create_course(conn, &course_input("高等数学"))?;
        let c2 = repo::create_course(conn, &course_input("数据结构"))?;

        let d1 = deadlines::create_deadline(
            conn,
            &CreateDeadlineInput {
                title: "  第三章习题  ".into(),
                due_date: "2026-12-30".into(),
                course_id: Some(c1.id.clone()),
            },
        )?;
        assert_eq!(d1.title, "第三章习题");
        assert!(!d1.done);
        let d2 = deadlines::create_deadline(
            conn,
            &CreateDeadlineInput {
                title: "线代小测".into(),
                due_date: "2026-12-28".into(),
                course_id: Some(c1.id.clone()),
            },
        )?;
        let d3 = deadlines::create_deadline(
            conn,
            &CreateDeadlineInput {
                title: "课程设计".into(),
                due_date: "2027-01-10".into(),
                course_id: Some(c2.id.clone()),
            },
        )?;

        // Open items first, nearest due date first.
        let all = deadlines::list_deadlines(conn, None, false)?;
        let ids: Vec<&str> = all.iter().map(|d| d.id.as_str()).collect();
        assert_eq!(ids, vec![d2.id.as_str(), d1.id.as_str(), d3.id.as_str()]);

        // Course filter.
        let only_c1 = deadlines::list_deadlines(conn, Some(&c1.id), false)?;
        assert_eq!(only_c1.len(), 2);
        assert!(only_c1.iter().all(|d| d.course_id.as_deref() == Some(c1.id.as_str())));

        // Mark done → hidden from the open list, shown last when include_done.
        let done = deadlines::update_deadline(
            conn,
            &UpdateDeadlineInput {
                id: d2.id.clone(),
                title: None,
                due_date: None,
                done: Some(true),
            },
        )?;
        assert!(done.done);
        assert_eq!(done.title, "线代小测");
        let open = deadlines::list_deadlines(conn, None, false)?;
        assert_eq!(open.len(), 2);
        assert!(open.iter().all(|d| d.id != d2.id));
        let with_done = deadlines::list_deadlines(conn, None, true)?;
        assert_eq!(with_done.len(), 3);
        assert_eq!(with_done.last().unwrap().id, d2.id);

        // Title / due date edits are validated.
        let renamed = deadlines::update_deadline(
            conn,
            &UpdateDeadlineInput {
                id: d1.id.clone(),
                title: Some("第三章习题（改）".into()),
                due_date: Some("2026-12-31".into()),
                done: None,
            },
        )?;
        assert_eq!(renamed.title, "第三章习题（改）");
        assert_eq!(renamed.due_date, "2026-12-31");

        // Validation: blank title, impossible date, missing / deleted course.
        assert!(deadlines::create_deadline(
            conn,
            &CreateDeadlineInput { title: "  ".into(), due_date: "2026-12-31".into(), course_id: None }
        )
        .is_err());
        assert!(deadlines::create_deadline(
            conn,
            &CreateDeadlineInput { title: "坏日期".into(), due_date: "2026-02-30".into(), course_id: None }
        )
        .is_err());
        assert!(deadlines::create_deadline(
            conn,
            &CreateDeadlineInput {
                title: "不存在课程".into(),
                due_date: "2026-12-31".into(),
                course_id: Some("missing-course".into()),
            }
        )
        .is_err());

        // A deadline without a course is allowed (personal DDL).
        let personal = deadlines::create_deadline(
            conn,
            &CreateDeadlineInput {
                title: "报名四级".into(),
                due_date: "2026-12-29".into(),
                course_id: None,
            },
        )?;
        assert!(personal.course_id.is_none());

        // Delete removes it; deleting again reports NotFound.
        deadlines::delete_deadline(conn, &d3.id)?;
        assert!(matches!(
            deadlines::delete_deadline(conn, &d3.id),
            Err(AppError::NotFound(_))
        ));
        assert!(matches!(
            deadlines::update_deadline(
                conn,
                &UpdateDeadlineInput { id: "missing".into(), title: None, due_date: None, done: Some(true) }
            ),
            Err(AppError::NotFound(_))
        ));

        // Soft-deleting a course stops new deadlines from pointing at it.
        repo::delete_course(conn, &c2.id)?;
        assert!(deadlines::create_deadline(
            conn,
            &CreateDeadlineInput {
                title: "已删课程".into(),
                due_date: "2026-12-31".into(),
                course_id: Some(c2.id.clone()),
            }
        )
        .is_err());
        Ok(())
    })
    .unwrap();
}

// ---------------------------------------------------------------------------
// v0.4.7 加固存档：完整备份含截图/手写、校验、硬链接复用、轮转清理
// ---------------------------------------------------------------------------

#[test]
fn backup_bundle_includes_clips_and_ink_and_restores_them() {
    use noteforge_lib::db::system;

    let root = std::env::temp_dir().join(format!("noteforge-backup-assets-{}", Uuid::new_v4()));
    std::fs::create_dir_all(root.join("library/sub")).unwrap();
    std::fs::create_dir_all(root.join("clips")).unwrap();
    std::fs::create_dir_all(root.join("noteforge_ink")).unwrap();
    std::fs::create_dir_all(root.join("covers")).unwrap();
    std::fs::write(root.join("library/sub/lecture.pdf"), b"%PDF-1.4 fake lecture").unwrap();
    std::fs::write(root.join("clips/clip-1.png"), b"PNG-CLIP-DATA").unwrap();
    std::fs::write(root.join("noteforge_ink/note-1.json"), br#"{"strokes":[1,2,3]}"#).unwrap();
    std::fs::write(root.join("covers/doc-1.jpg"), b"cover-cache").unwrap();

    let db = Database::open(&root.join("noteforge.db")).expect("open file db");
    let backup = system::backup_database(&db).unwrap();
    assert_eq!(backup.attachment_count, 3);
    assert_eq!(backup.clip_count, 1);
    assert_eq!(backup.ink_count, 1);
    assert_eq!(backup.reused_count, 0);
    let bundle = std::path::PathBuf::from(&backup.path);
    assert!(bundle.join("library/sub/lecture.pdf").is_file());
    assert!(bundle.join("clips/clip-1.png").is_file());
    assert!(bundle.join("noteforge_ink/note-1.json").is_file());
    assert!(
        !bundle.join("covers").exists(),
        "regenerable covers cache must not be bundled"
    );

    let manifest: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(bundle.join("manifest.json")).unwrap())
            .unwrap();
    assert_eq!(manifest["version"], 2);

    let entries = system::list_backups(&db).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].kind, "bundle");
    assert_eq!(entries[0].attachment_count, 3);
    assert_eq!(entries[0].clip_count, 1);
    assert_eq!(entries[0].ink_count, 1);

    let report = system::verify_backup(&db, &entries[0].file_name).unwrap();
    assert!(report.ok, "problems: {:?}", report.problems);
    assert_eq!(report.checked_files, 4);

    // Mutate live assets, then restore: clips & ink must come back too.
    std::fs::remove_file(root.join("clips/clip-1.png")).unwrap();
    std::fs::write(root.join("noteforge_ink/note-1.json"), b"corrupted").unwrap();
    std::fs::remove_file(root.join("library/sub/lecture.pdf")).unwrap();
    let restored = system::restore_backup(&db, &entries[0].file_name).unwrap();
    assert_eq!(restored.attachment_count, 3);
    assert_eq!(
        std::fs::read(root.join("clips/clip-1.png")).unwrap(),
        b"PNG-CLIP-DATA"
    );
    assert_eq!(
        std::fs::read(root.join("noteforge_ink/note-1.json")).unwrap(),
        br#"{"strokes":[1,2,3]}"#
    );
    assert_eq!(
        std::fs::read(root.join("library/sub/lecture.pdf")).unwrap(),
        b"%PDF-1.4 fake lecture"
    );

    // Tamper with a clip inside the original bundle: verify reports it and
    // restore refuses instead of silently restoring a broken image.
    // (Unlink first: the safety snapshot hard-linked the same inode.)
    let clip_path = bundle.join("clips/clip-1.png");
    std::fs::remove_file(&clip_path).unwrap();
    std::fs::write(&clip_path, b"TAMPERED-CLIP").unwrap();
    let report = system::verify_backup(&db, &entries[0].file_name).unwrap();
    assert!(!report.ok);
    assert!(
        report.problems.iter().any(|p| p.contains("clips/clip-1.png")),
        "problems: {:?}",
        report.problems
    );
    assert!(matches!(
        system::restore_backup(&db, &entries[0].file_name),
        Err(AppError::Validation(_))
    ));

    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn second_backup_reuses_unchanged_assets_via_hardlink() {
    use noteforge_lib::db::system;

    let root = std::env::temp_dir().join(format!("noteforge-backup-reuse-{}", Uuid::new_v4()));
    std::fs::create_dir_all(root.join("library")).unwrap();
    std::fs::create_dir_all(root.join("clips")).unwrap();
    std::fs::create_dir_all(root.join("noteforge_ink")).unwrap();
    std::fs::write(root.join("library/a.pdf"), vec![7u8; 64 * 1024]).unwrap();
    std::fs::write(root.join("clips/c.png"), b"old clip content").unwrap();
    std::fs::write(root.join("noteforge_ink/i.json"), br#"{"page":1}"#).unwrap();

    let db = Database::open(&root.join("noteforge.db")).expect("open file db");
    let first = system::backup_database(&db).unwrap();
    assert_eq!(first.reused_count, 0);
    assert_eq!(first.attachment_count, 3);
    std::thread::sleep(std::time::Duration::from_millis(20));

    let second = system::backup_database(&db).unwrap();
    assert_eq!(second.reused_count, 3, "unchanged assets should be hard-linked");
    assert!(second.reused_bytes >= 64 * 1024);
    std::thread::sleep(std::time::Duration::from_millis(20));

    // Change one clip: only that file is copied, the other two stay reused.
    std::fs::remove_file(root.join("clips/c.png")).unwrap();
    std::fs::write(root.join("clips/c.png"), b"new clip content").unwrap();
    let third = system::backup_database(&db).unwrap();
    assert_eq!(third.reused_count, 2);

    let entries = system::list_backups(&db).unwrap();
    assert_eq!(entries.len(), 3);
    for entry in &entries {
        let report = system::verify_backup(&db, &entry.file_name).unwrap();
        assert!(report.ok, "{}: {:?}", entry.file_name, report.problems);
    }

    // Prune the oldest bundle: newer hard-linked copies must stay intact.
    let report = system::prune_backups(&db, 2, false).unwrap();
    assert_eq!(report.removed.len(), 1);
    assert!(report.problems.is_empty(), "{:?}", report.problems);
    let remaining = system::list_backups(&db).unwrap();
    assert_eq!(remaining.len(), 2);
    let second_bundle = std::path::Path::new(&second.path);
    assert_eq!(
        std::fs::read(second_bundle.join("clips/c.png")).unwrap(),
        b"old clip content"
    );
    let third_bundle = std::path::Path::new(&third.path);
    assert_eq!(
        std::fs::read(third_bundle.join("clips/c.png")).unwrap(),
        b"new clip content"
    );
    for entry in &remaining {
        let verify = system::verify_backup(&db, &entry.file_name).unwrap();
        assert!(verify.ok, "{}: {:?}", entry.file_name, verify.problems);
    }

    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn prune_backups_keeps_newest_n_and_premigrate_snapshots() {
    use noteforge_lib::db::system;

    let root = std::env::temp_dir().join(format!("noteforge-backup-prune-{}", Uuid::new_v4()));
    std::fs::create_dir_all(root.join("library")).unwrap();
    let asset_bytes = 2 * 1024 * 1024;
    std::fs::write(root.join("library/big.pdf"), vec![9u8; asset_bytes]).unwrap();

    let db = Database::open(&root.join("noteforge.db")).expect("open file db");
    let mut bundles = Vec::new();
    for _ in 0..3 {
        bundles.push(system::backup_database(&db).unwrap());
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let backups_dir = root.join("backups");
    // Legacy db-only backup (older than every bundle) + pre-migration snapshot.
    let legacy_db = backups_dir.join("noteforge-backup-2020-01-01T00-00-00-000Z.db");
    std::fs::copy(bundles[0].path.as_str().to_owned() + "/noteforge.db", &legacy_db).unwrap();
    let premigrate = backups_dir.join("noteforge-backup-premigrate-v5-to-v6-2026-01-01T00-00-00-000Z.db");
    std::fs::write(&premigrate, b"premigrate-snapshot").unwrap();

    // Legacy db-only backups are still verifiable on their own.
    let legacy_report = system::verify_backup(&db, "noteforge-backup-2020-01-01T00-00-00-000Z.db").unwrap();
    assert!(legacy_report.ok, "{:?}", legacy_report.problems);
    assert_eq!(legacy_report.kind, "legacy");

    let entries = system::list_backups(&db).unwrap();
    assert_eq!(entries.iter().filter(|e| e.kind == "bundle").count(), 3);
    assert_eq!(entries.iter().filter(|e| e.kind == "legacy").count(), 1);
    assert_eq!(entries.iter().filter(|e| e.kind == "premigrate").count(), 1);

    // Dry run previews the deletion without touching any file.
    let preview = system::prune_backups(&db, 2, true).unwrap();
    assert!(preview.dry_run);
    assert_eq!(preview.keep_n, 2);
    assert_eq!(preview.kept, 2);
    assert_eq!(preview.skipped_premigrate, 1);
    assert_eq!(preview.removed.len(), 2, "oldest bundle + legacy db");
    assert!(preview.freed_bytes > 0);
    assert!(bundles.iter().all(|b| std::path::Path::new(&b.path).is_dir()));
    assert!(legacy_db.is_file());

    let report = system::prune_backups(&db, 2, false).unwrap();
    assert!(!report.dry_run);
    assert_eq!(report.removed.len(), 2);
    assert_eq!(report.freed_bytes, preview.freed_bytes);
    assert!(report.problems.is_empty(), "{:?}", report.problems);
    // Shared attachment is still referenced by the two kept bundles, so only
    // the db/manifest/legacy bytes are actually released.
    assert!(
        report.freed_bytes < asset_bytes as u64,
        "hard-linked asset must not be counted as freed: {}",
        report.freed_bytes
    );
    assert!(!std::path::Path::new(&bundles[0].path).exists());
    assert!(!legacy_db.exists());
    assert!(premigrate.is_file(), "pre-migration snapshots are never pruned");
    assert!(std::path::Path::new(&bundles[1].path).is_dir());
    assert!(std::path::Path::new(&bundles[2].path).is_dir());

    let after = system::list_backups(&db).unwrap();
    assert_eq!(after.iter().filter(|e| e.kind == "bundle").count(), 2);
    assert_eq!(after.iter().filter(|e| e.kind == "legacy").count(), 0);
    for entry in after.iter().filter(|e| e.kind == "bundle") {
        let verify = system::verify_backup(&db, &entry.file_name).unwrap();
        assert!(verify.ok, "{}: {:?}", entry.file_name, verify.problems);
    }

    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn verify_and_restore_accept_v1_manifest_bundles() {
    use noteforge_lib::db::system;

    let root = std::env::temp_dir().join(format!("noteforge-backup-v1-{}", Uuid::new_v4()));
    std::fs::create_dir_all(root.join("library")).unwrap();
    std::fs::write(root.join("library/old.pdf"), b"legacy library asset").unwrap();

    let db = Database::open(&root.join("noteforge.db")).expect("open file db");
    let backup = system::backup_database(&db).unwrap();
    let bundle = std::path::PathBuf::from(&backup.path);
    // Rewrite the manifest into the v1 shape: rel_path relative to library/.
    let manifest_path = bundle.join("manifest.json");
    let mut manifest: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&manifest_path).unwrap()).unwrap();
    manifest["version"] = serde_json::json!(1);
    manifest["files"][0]["relPath"] = serde_json::json!("old.pdf");
    std::fs::write(&manifest_path, serde_json::to_string_pretty(&manifest).unwrap()).unwrap();

    let file_name = bundle.file_name().unwrap().to_str().unwrap().to_string();
    let report = system::verify_backup(&db, &file_name).unwrap();
    assert!(report.ok, "problems: {:?}", report.problems);
    assert_eq!(report.checked_files, 2);

    std::fs::remove_file(root.join("library/old.pdf")).unwrap();
    let restored = system::restore_backup(&db, &file_name).unwrap();
    assert_eq!(restored.attachment_count, 1);
    assert_eq!(
        std::fs::read(root.join("library/old.pdf")).unwrap(),
        b"legacy library asset"
    );

    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn harness_task_question_backfills_only_while_pending() {
    use noteforge_lib::db::harness;
    use noteforge_lib::models::CreateHarnessTaskInput;

    let db = Database::open_in_memory().expect("open db");
    let task_id = db
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("拍题回填课"))?;
            let task = harness::create_task(
                conn,
                &CreateHarnessTaskInput {
                    course_id: Some(course.id.clone()),
                    title: "拍题 · 01-01 09:30".into(),
                    question_md: "（图片拍题：离线 OCR 未识别到文字，请看任务截图里的题目。）".into(),
                    capture_path: Some("D:/clips/clip-question-1.png".into()),
                    ..Default::default()
                },
            )?;
            Ok(task.id)
        })
        .unwrap();

    // 空文本忽略、超长报错。
    db.with_conn(|conn| {
        let unchanged = harness::update_task_question(conn, &task_id, "   ")?;
        assert!(unchanged.question_md.contains("离线 OCR 未识别到文字"));
        let too_long = "字".repeat(8001);
        assert!(harness::update_task_question(conn, &task_id, &too_long).is_err());
        Ok(())
    })
    .unwrap();

    // pending 状态回填题面文字。
    db.with_conn(|conn| {
        let updated = harness::update_task_question(conn, &task_id, "求极限 lim x→0 sinx/x")?;
        assert_eq!(updated.status, "pending");
        assert_eq!(updated.question_md, "求极限 lim x→0 sinx/x");
        let fetched = harness::get_task(conn, &task_id, false)?;
        assert_eq!(fetched.question_md, "求极限 lim x→0 sinx/x");
        Ok(())
    })
    .unwrap();

    // 被 Harness 领取后不再覆盖题面。
    db.with_conn(|conn| {
        let claimed = harness::claim_task(conn, Some(&task_id), "worker-a", 600)?;
        assert!(claimed.is_some());
        let locked = harness::update_task_question(conn, &task_id, "迟到的 OCR 文本")?;
        assert_eq!(locked.question_md, "求极限 lim x→0 sinx/x");
        Ok(())
    })
    .unwrap();
}

#[test]
fn harness_tasks_relay_via_feed_with_claim_and_completion() {
    use noteforge_lib::db::harness;
    use noteforge_lib::models::CreateHarnessTaskInput;

    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");

    let (course_id, task_id) = a
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("平板队列课"))?;
            let task = harness::create_task(
                conn,
                &CreateHarnessTaskInput {
                    course_id: Some(course.id.clone()),
                    title: "第 12 页积分题".into(),
                    question_md: "求 ∫ x^2 dx".into(),
                    capture_path: Some("D:/old-device/clips/shot-abc.png".into()),
                    ..Default::default()
                },
            )?;
            Ok((course.id, task.id))
        })
        .unwrap();

    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    assert!(feed_a.changes.iter().any(|ch| ch.entity_type == "harness_task" && ch.entity_id == task_id));
    let report_b = b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();
    assert_eq!(report_b.merge.harness_tasks_inserted, 1);

    b.with_conn(|conn| {
        let t = harness::get_task(conn, &task_id, false)?;
        assert_eq!(t.status, "pending");
        assert_eq!(t.course_id.as_deref(), Some(course_id.as_str()));
        assert_eq!(t.capture_path.as_deref(), Some("D:/old-device/clips/shot-abc.png"));
        Ok(())
    })
    .unwrap();

    // B claims it; the running status + lease travels back to A via feed.
    let claimed = b.with_conn(|conn| harness::claim_task(conn, None, "worker-b", 600)).unwrap();
    assert!(claimed.is_some(), "B should claim the pending task");
    std::thread::sleep(std::time::Duration::from_millis(20));
    let feed_b = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None)).unwrap();
    a.with_conn(|conn| {
        let t = harness::get_task(conn, &task_id, false)?;
        assert_eq!(t.status, "running");
        assert_eq!(t.claimed_by.as_deref(), Some("worker-b"));
        assert!(t.lease_expires_at.is_some());
        Ok(())
    })
    .unwrap();
}

#[test]
fn harness_task_delete_tombstone_propagates_via_bundle_without_resurrection() {
    use noteforge_lib::db::harness;
    use noteforge_lib::models::CreateHarnessTaskInput;

    // A = 电脑端（整包同步的权威副本），B = 平板。
    let pc = Database::open_in_memory().expect("open PC");
    let tablet = Database::open_in_memory().expect("open tablet");
    let third = Database::open_in_memory().expect("open third device");

    let task_id = pc
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("平板删任务课"))?;
            let task = harness::create_task(
                conn,
                &CreateHarnessTaskInput {
                    course_id: Some(course.id.clone()),
                    title: "第 7 页证明题".into(),
                    question_md: "证明题内容".into(),
                    ..Default::default()
                },
            )?;
            Ok(task.id)
        })
        .unwrap();

    // PC bundle -> tablet：任务先到平板上。
    let bundle_pc = pc
        .with_conn(|conn| sync::export_sync_bundle(conn, None))
        .unwrap();
    tablet
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle_pc))
        .unwrap();
    assert_eq!(
        tablet.with_conn(|conn| harness::list_tasks(conn, None)).unwrap().len(),
        1
    );

    // 平板删任务：行保留为墓碑（deleted_at 非空），不再出现在队列 / 可领取列表 / 详情里。
    std::thread::sleep(std::time::Duration::from_millis(10));
    tablet.with_conn(|conn| harness::delete_task(conn, &task_id)).unwrap();
    assert!(tablet.with_conn(|conn| harness::list_tasks(conn, None)).unwrap().is_empty());
    assert!(tablet.with_conn(harness::claimable_tasks).unwrap().is_empty());
    assert!(tablet.with_conn(|conn| harness::get_task(conn, &task_id, false)).is_err());

    // 墓碑必须随整包导出，且是 camelCase 的 deletedAt。
    let bundle_tablet = tablet
        .with_conn(|conn| sync::export_sync_bundle(conn, None))
        .unwrap();
    let tombstone = bundle_tablet
        .harness_tasks
        .iter()
        .find(|t| t.id == task_id)
        .expect("deleted harness task must stay in the bundle as a tombstone");
    assert!(tombstone.deleted_at.is_some(), "tombstone must carry deletedAt");
    let json = serde_json::to_value(&bundle_tablet).unwrap();
    assert!(json["harnessTasks"][0]["deletedAt"].is_string());

    // 平板整包 -> PC：PC 采用更新的墓碑，队列 / 可领取列表同步清空。
    pc.with_conn(|conn| sync::import_sync_bundle(conn, &bundle_tablet))
        .unwrap();
    assert!(
        pc.with_conn(|conn| harness::list_tasks(conn, None)).unwrap().is_empty(),
        "PC queue must drop the task deleted on the tablet"
    );
    assert!(pc.with_conn(harness::claimable_tasks).unwrap().is_empty());
    assert!(pc.with_conn(|conn| harness::get_task(conn, &task_id, false)).is_err());

    // PC 整包再发回平板：不能复活（这正是修复前“过一会儿又从 PC 同步回来”的路径）。
    let bundle_pc_after = pc
        .with_conn(|conn| sync::export_sync_bundle(conn, None))
        .unwrap();
    tablet
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle_pc_after))
        .unwrap();
    assert!(tablet.with_conn(|conn| harness::list_tasks(conn, None)).unwrap().is_empty());
    assert!(tablet.with_conn(harness::claimable_tasks).unwrap().is_empty());

    // sync-v2 变更流同样以行内墓碑传播，第三台设备冷启动收到后也不会进队列。
    let feed_pc = pc.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    third
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_pc, None))
        .unwrap();
    assert!(third.with_conn(|conn| harness::list_tasks(conn, None)).unwrap().is_empty());
    let deleted_on_third: Option<String> = third
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT deleted_at FROM harness_tasks WHERE id = ?1",
                rusqlite::params![task_id],
                |r| r.get(0),
            )?)
        })
        .unwrap();
    assert!(deleted_on_third.is_some(), "third device must receive the tombstone row");
}

#[test]
fn deadlines_sync_via_bundle_and_feed_with_lww_and_old_bundle_compat() {
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let c = Database::open_in_memory().expect("open C");

    fn fetch_deadline(
        conn: &rusqlite::Connection,
        id: &str,
    ) -> AppResult<noteforge_lib::models::Deadline> {
        deadlines::list_deadlines(conn, None, true)?
            .into_iter()
            .find(|d| d.id == id)
            .ok_or_else(|| AppError::NotFound(format!("deadline {id} not found")))
    }

    let (deadline_id, course_id) = a
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("DDL 同步课"))?;
            let created = deadlines::create_deadline(
                conn,
                &CreateDeadlineInput {
                    title: "第三章作业".into(),
                    due_date: "2026-12-31".into(),
                    course_id: Some(course.id.clone()),
                },
            )?;
            // Migration 0010 trigger must log the INSERT into sync_changes.
            let logged: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sync_changes
                  WHERE entity_type = 'deadline' AND entity_id = ?1 AND op = 'upsert'",
                rusqlite::params![created.id],
                |r| r.get(0),
            )?;
            assert_eq!(logged, 1, "deadline insert must be recorded in sync_changes");
            Ok((created.id, course.id))
        })
        .unwrap();

    // Export bundle carries deadlines with camelCase fields.
    let bundle_a = a
        .with_conn(|conn| sync::export_sync_bundle(conn, None))
        .unwrap();
    assert_eq!(bundle_a.deadlines.len(), 1);
    assert_eq!(bundle_a.deadlines[0].id, deadline_id);
    assert_eq!(bundle_a.deadlines[0].title, "第三章作业");
    assert_eq!(bundle_a.deadlines[0].due_date, "2026-12-31");
    assert_eq!(bundle_a.deadlines[0].done, 0);
    assert_eq!(
        bundle_a.deadlines[0].course_id.as_deref(),
        Some(course_id.as_str())
    );
    let json = serde_json::to_value(&bundle_a).unwrap();
    assert_eq!(json["deadlines"][0]["dueDate"], "2026-12-31");
    assert_eq!(json["deadlines"][0]["courseId"], course_id);

    // LWW insert on B.
    let report_b = b
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle_a))
        .unwrap();
    assert_eq!(report_b.deadlines_inserted, 1);
    assert_eq!(report_b.deadlines_updated, 0);
    b.with_conn(|conn| {
        let row = fetch_deadline(conn, &deadline_id)?;
        assert_eq!(row.title, "第三章作业");
        assert_eq!(row.done, false);
        assert_eq!(row.course_id.as_deref(), Some(course_id.as_str()));
        Ok(())
    })
    .unwrap();

    // Re-importing the same bundle is a no-op.
    let report_again = b
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle_a))
        .unwrap();
    assert_eq!(report_again.deadlines_inserted, 0);
    assert_eq!(report_again.deadlines_updated, 0);

    // A marks the DDL done; the newer state must win over B's stale copy.
    std::thread::sleep(std::time::Duration::from_millis(20));
    a.with_conn(|conn| {
        deadlines::update_deadline(
            conn,
            &UpdateDeadlineInput {
                id: deadline_id.clone(),
                done: Some(true),
                ..Default::default()
            },
        )?;
        Ok(())
    })
    .unwrap();
    let bundle_a2 = a
        .with_conn(|conn| sync::export_sync_bundle(conn, None))
        .unwrap();
    assert_eq!(bundle_a2.deadlines[0].done, 1);
    let report_b2 = b
        .with_conn(|conn| sync::import_sync_bundle(conn, &bundle_a2))
        .unwrap();
    assert_eq!(report_b2.deadlines_updated, 1);
    b.with_conn(|conn| {
        assert!(fetch_deadline(conn, &deadline_id)?.done);
        // Importing the older bundle afterwards must NOT regress done back to 0.
        Ok(())
    })
    .unwrap();
    b.with_conn(|conn| sync::import_sync_bundle(conn, &bundle_a))
        .unwrap();
    b.with_conn(|conn| {
        assert!(
            fetch_deadline(conn, &deadline_id)?.done,
            "older bundle must not overwrite the newer deadline"
        );
        Ok(())
    })
    .unwrap();

    // Backward compatibility: a legacy bundle with no `deadlines` key at all.
    let mut legacy_value = serde_json::to_value(&bundle_a).unwrap();
    legacy_value
        .as_object_mut()
        .unwrap()
        .remove("deadlines")
        .expect("deadlines key present");
    let legacy_bundle: noteforge_lib::models::SyncBundle =
        serde_json::from_value(legacy_value).expect("old bundle without deadlines parses");
    assert!(legacy_bundle.deadlines.is_empty());
    let legacy_report = c
        .with_conn(|conn| sync::import_sync_bundle(conn, &legacy_bundle))
        .unwrap();
    assert_eq!(legacy_report.deadlines_inserted, 0);
    assert_eq!(legacy_report.courses_inserted, 1);

    // Feed path: A's upsert travels to the fresh device C as a delta bundle.
    let feed_a = a
        .with_conn(|conn| sync_v2::export_sync_feed(conn))
        .unwrap();
    assert!(feed_a
        .changes
        .iter()
        .any(|ch| ch.entity_type == "deadline" && ch.entity_id == deadline_id && ch.op == "upsert"));
    assert!(
        feed_a.bundle.deadlines.iter().any(|d| d.id == deadline_id),
        "delta bundle must carry the deadline row"
    );
    let feed_report_c = c
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None))
        .unwrap();
    assert_eq!(feed_report_c.merge.deadlines_inserted, 1);
    c.with_conn(|conn| {
        assert!(fetch_deadline(conn, &deadline_id)?.done);
        Ok(())
    })
    .unwrap();

    // Hard delete on A becomes a purge change; C removes its copy.
    a.with_conn(|conn| deadlines::delete_deadline(conn, &deadline_id))
        .unwrap();
    let feed_purge = a
        .with_conn(|conn| sync_v2::export_sync_feed(conn))
        .unwrap();
    assert!(feed_purge.changes.iter().any(|ch| {
        ch.entity_type == "deadline" && ch.entity_id == deadline_id && ch.op == "purge"
    }));
    assert!(feed_purge.bundle.deadlines.is_empty());
    let purge_report = c
        .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_purge, None))
        .unwrap();
    assert_eq!(purge_report.purged, 1);
    c.with_conn(|conn| {
        assert!(
            fetch_deadline(conn, &deadline_id).is_err(),
            "purged deadline must be removed on C"
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn lan_hub_relays_reader_clips_and_legacy_capture_route() {
    use noteforge_lib::lan_sync;
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpListener, TcpStream};
    use std::sync::Arc;
    use std::time::Duration;

    fn http_call_with(
        addr: SocketAddr,
        method: &str,
        path: &str,
        body: &[u8],
        headers: &[(&str, &str)],
    ) -> (u16, Vec<u8>) {
        let mut stream = TcpStream::connect(addr).expect("connect lan hub");
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut head = format!(
            "{} {} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Length: {}\r\n",
            method,
            path,
            body.len()
        );
        for (name, value) in headers {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).unwrap();
        stream.write_all(body).unwrap();
        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();
        let split = response
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .expect("response header separator");
        let head = String::from_utf8_lossy(&response[..split]);
        let status = head
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u16>().ok())
            .expect("HTTP status");
        (status, response[split + 4..].to_vec())
    }

    let root = std::env::temp_dir().join(format!("nf-lan-clips-{}", Uuid::new_v4()));
    let pc_dir = root.join("pc");
    std::fs::create_dir_all(pc_dir.join("clips")).unwrap();
    let pc_clip = [0x89u8, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
    std::fs::write(pc_dir.join("clips").join("clip-pc.png"), pc_clip).unwrap();
    let pc_db = Arc::new(Database::open(&pc_dir.join("noteforge.db")).unwrap());

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let server = lan_sync::spawn_server(
        listener,
        Arc::clone(&pc_db),
        pc_dir.clone(),
        Arc::new(|_| {}),
        "482917".to_string(),
    );
    let code = server.pairing_code.clone();
    let header = [("X-NoteForge-Pairing", code.as_str())];

    // Pairing guard applies to the new route too.
    let (unauth, _) = http_call_with(addr, "GET", "/noteforge/clips/clip-pc.png", b"", &[]);
    assert_eq!(unauth, 401);
    let (unauth_head, _) = http_call_with(addr, "HEAD", "/noteforge/clips/clip-pc.png", b"", &[]);
    assert_eq!(unauth_head, 401);

    // Desktop -> tablet: GET / HEAD under the new /noteforge/clips/ route.
    let (head_code, _) = http_call_with(addr, "HEAD", "/noteforge/clips/clip-pc.png", b"", &header);
    assert_eq!(head_code, 200);
    let (get_code, body) =
        http_call_with(addr, "GET", "/noteforge/clips/clip-pc.png", b"", &header);
    assert_eq!(get_code, 200);
    assert_eq!(body, pc_clip);

    // Legacy /noteforge/harness-captures/ route keeps serving the same clips dir.
    let (legacy_code, legacy_body) = http_call_with(
        addr,
        "GET",
        "/noteforge/harness-captures/clip-pc.png",
        b"",
        &header,
    );
    assert_eq!(legacy_code, 200);
    assert_eq!(legacy_body, pc_clip);

    // Tablet -> desktop: PUT a new reader clip under /noteforge/clips/.
    let tablet_clip = [0x89u8, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 9, 8, 7];
    let (put_code, _) = http_call_with(
        addr,
        "PUT",
        "/noteforge/clips/clip-tablet.png",
        &tablet_clip,
        &header,
    );
    assert_eq!(put_code, 201);
    assert_eq!(
        std::fs::read(pc_dir.join("clips").join("clip-tablet.png")).unwrap(),
        tablet_clip
    );
    let (head_new, _) =
        http_call_with(addr, "HEAD", "/noteforge/clips/clip-tablet.png", b"", &header);
    assert_eq!(head_new, 200);

    // Legacy harness capture PUT still works for older tablet builds.
    let (legacy_put, _) = http_call_with(
        addr,
        "PUT",
        "/noteforge/harness-captures/deadbeef.png",
        &pc_clip,
        &header,
    );
    assert_eq!(legacy_put, 201);
    assert!(pc_dir.join("clips").join("deadbeef.png").is_file());

    // Only .png allowed; traversal rejected.
    let (bad_ext, _) =
        http_call_with(addr, "GET", "/noteforge/clips/notes.txt", b"", &header);
    assert_eq!(bad_ext, 400);
    let (traversal, _) = http_call_with(
        addr,
        "GET",
        "/noteforge/clips/..%2Fsecret.png",
        b"",
        &header,
    );
    assert_eq!(traversal, 400);

    server.shutdown();
    drop(pc_db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn webdav_sync_relays_referenced_clips_even_in_text_only_mode() {
    use noteforge_lib::commands::sync::{webdav_sync_with_storage, WebDavStorage};
    use std::collections::{HashMap, HashSet};
    use std::path::Path;
    use std::sync::Mutex;

    #[derive(Default)]
    struct MemDavStorage {
        files: Mutex<HashMap<String, Vec<u8>>>,
        dirs: Mutex<HashSet<String>>,
    }

    impl MemDavStorage {
        fn child_names(&self, url: &str) -> Vec<String> {
            let prefix = format!("{}/", url.trim_end_matches('/'));
            let files = self.files.lock().unwrap();
            let mut names: Vec<String> = files
                .keys()
                .filter_map(|k| k.strip_prefix(&prefix))
                .filter(|rest| !rest.is_empty() && !rest.contains('/'))
                .map(|rest| rest.to_string())
                .collect();
            names.sort();
            names
        }
    }

    impl WebDavStorage for MemDavStorage {
        fn mkcol(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            self.dirs.lock().unwrap().insert(url.to_string());
            Ok((201, Vec::new()))
        }
        fn propfind(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            let mut xml = String::from("<multistatus>");
            for name in self.child_names(url) {
                xml.push_str(&format!(
                    "<response><href>{}/{name}</href></response>",
                    url.trim_end_matches('/')
                ));
            }
            xml.push_str("</multistatus>");
            Ok((207, xml.into_bytes()))
        }
        fn get(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            match self.files.lock().unwrap().get(url) {
                Some(bytes) => Ok((200, bytes.clone())),
                None => Ok((404, Vec::new())),
            }
        }
        fn head(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            let code = if self.files.lock().unwrap().contains_key(url) {
                200
            } else {
                404
            };
            Ok((code, Vec::new()))
        }
        fn put_file(&self, url: &str, local: &Path, _timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
            let bytes = std::fs::read(local)?;
            self.files.lock().unwrap().insert(url.to_string(), bytes);
            Ok((201, Vec::new()))
        }
        fn put_bytes(&self, url: &str, bytes: &[u8], _timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
            self.files
                .lock()
                .unwrap()
                .insert(url.to_string(), bytes.to_vec());
            Ok((201, Vec::new()))
        }
        fn move_to(
            &self,
            url: &str,
            destination: &str,
            _extra_headers: &[(&str, String)],
        ) -> AppResult<(u16, Vec<u8>)> {
            let mut files = self.files.lock().unwrap();
            match files.remove(url) {
                Some(bytes) => {
                    files.insert(destination.to_string(), bytes);
                    Ok((201, Vec::new()))
                }
                None => Ok((404, Vec::new())),
            }
        }
        fn delete(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            self.files.lock().unwrap().remove(url);
            Ok((204, Vec::new()))
        }
        fn get_to_file(
            &self,
            url: &str,
            target: &Path,
            _resume: bool,
            _timeout_secs: u64,
        ) -> AppResult<(u16, Vec<u8>)> {
            let found = self.files.lock().unwrap().get(url).cloned();
            match found {
                Some(bytes) => {
                    if let Some(parent) = target.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    std::fs::write(target, bytes)?;
                    Ok((200, Vec::new()))
                }
                None => Ok((404, Vec::new())),
            }
        }
        fn list_remote_names(&self, url: &str) -> Option<Vec<String>> {
            Some(self.child_names(url))
        }
    }

    let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 11, 22, 33, 44];
    let storage = MemDavStorage::default();
    let base = format!("http://dav.test/clips-{}", Uuid::new_v4());

    let root_a = std::env::temp_dir().join(format!("nf-clips-relay-a-{}", Uuid::new_v4()));
    std::fs::create_dir_all(root_a.join("clips")).unwrap();
    std::fs::write(root_a.join("clips").join("clip-aaa.png"), &png).unwrap();
    // Unreferenced clip must not be uploaded.
    std::fs::write(root_a.join("clips").join("clip-unused.png"), &png).unwrap();
    let db_a = Database::open(&root_a.join("noteforge.db")).unwrap();
    db_a.with_conn(|conn| -> AppResult<()> {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)
             ON CONFLICT(key) DO UPDATE SET value = '0'",
            rusqlite::params!["webdav_sync_attachments", repo::now_iso()],
        )?;
        let course = repo::create_course(conn, &course_input("截图同步课"))?;
        repo::create_note(
            conn,
            &CreateNoteInput {
                course_id: course.id,
                title: "含截图笔记".into(),
                content_md: "看图：\n\n![截图](noteforge-clip://clip-aaa.png)\n".into(),
                note_type: Some("note".into()),
                tags: None,
                document_id: None,
                parent_id: None,
            },
        )?;
        Ok(())
    })
    .unwrap();

    let report_a = webdav_sync_with_storage(&db_a, &base, "", &storage).expect("sync A");
    assert!(report_a.warnings.is_empty(), "warnings: {:?}", report_a.warnings);
    assert!(!report_a.sync_attachments, "test runs in text-only mode");
    assert_eq!(report_a.clip_files_uploaded, 1, "referenced clip uploaded");
    assert_eq!(report_a.clip_files_downloaded, 0);
    {
        let files = storage.files.lock().unwrap();
        assert_eq!(
            files
                .get(&format!("{base}/noteforge/clips/clip-aaa.png"))
                .map(|v| v.as_slice()),
            Some(png.as_slice()),
            "clip relay must ignore the text-only attachment toggle"
        );
        assert!(
            !files.contains_key(&format!("{base}/noteforge/clips/clip-unused.png")),
            "unreferenced clip must not be uploaded"
        );
    }

    // Fresh device B (also text-only): imports the note and downloads the clip.
    let root_b = std::env::temp_dir().join(format!("nf-clips-relay-b-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&root_b).unwrap();
    let db_b = Database::open(&root_b.join("noteforge.db")).unwrap();
    db_b.with_conn(|conn| -> AppResult<()> {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)
             ON CONFLICT(key) DO UPDATE SET value = '0'",
            rusqlite::params!["webdav_sync_attachments", repo::now_iso()],
        )?;
        Ok(())
    })
    .unwrap();
    let report_b = webdav_sync_with_storage(&db_b, &base, "", &storage).expect("sync B");
    assert!(report_b.warnings.is_empty(), "warnings: {:?}", report_b.warnings);
    assert!(!report_b.sync_attachments);
    assert_eq!(report_b.merge.notes_inserted, 1);
    assert_eq!(report_b.clip_files_downloaded, 1, "missing clip downloaded on B");
    assert_eq!(report_b.clip_files_uploaded, 0);
    assert_eq!(
        std::fs::read(root_b.join("clips").join("clip-aaa.png")).unwrap(),
        png,
        "clip bytes land in B's clips/ directory under the original file name"
    );

    // Second sync is idempotent: no duplicate upload/download traffic.
    let report_b2 = webdav_sync_with_storage(&db_b, &base, "", &storage).expect("sync B again");
    assert_eq!(report_b2.clip_files_downloaded, 0);
    assert_eq!(report_b2.clip_files_uploaded, 0);

    drop(db_a);
    drop(db_b);
    let _ = std::fs::remove_dir_all(&root_a);
    let _ = std::fs::remove_dir_all(&root_b);
}

#[test]
fn clip_name_reference_scanning_covers_notes_excerpts_and_rejects_unsafe_names() {
    use noteforge_lib::db::sync_v2::{
        collect_referenced_clip_names, extract_clip_names_from_markdown, is_syncable_clip_name,
    };

    let extracted = extract_clip_names_from_markdown(
        "a ![x](noteforge-clip://clip-aaa.png) b ![y](noteforge-clip://clip-bbb.png) \
         c [bad](noteforge-clip://../evil.png) d (noteforge-clip://clip-ccc.png?w=1)",
    );
    assert!(extracted.contains(&"clip-aaa.png".to_string()));
    assert!(extracted.contains(&"clip-bbb.png".to_string()));
    assert!(extracted.contains(&"clip-ccc.png".to_string()));
    assert!(!extracted.iter().any(|n| n.contains("..")));
    assert!(is_syncable_clip_name("clip-1234_ab.png"));
    assert!(!is_syncable_clip_name("../clip-1234.png"));
    assert!(!is_syncable_clip_name("clip-1234.jpg"));
    assert!(!is_syncable_clip_name("shot-1234.png"));

    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| -> AppResult<()> {
        let course = repo::create_course(conn, &course_input("截图引用课"))?;
        repo::create_note(
            conn,
            &note_input(
                &course.id,
                "引用两张截图",
                "![a](noteforge-clip://clip-note.png)",
            ),
        )?;
        // Paused/deleted note must not pull clips into the relay list.
        let deleted = repo::create_note(
            conn,
            &note_input(
                &course.id,
                "回收站笔记",
                "![b](noteforge-clip://clip-deleted.png)",
            ),
        )?;
        conn.execute(
            "UPDATE notes SET deleted_at = ?1 WHERE id = ?2",
            rusqlite::params!["2026-01-01T00:00:00.000Z", deleted.id],
        )?;

        let doc_path = std::env::temp_dir().join("nf-clip-ref.pdf");
        std::fs::write(&doc_path, b"%PDF-1.4 x").unwrap();
        let doc = documents::create_document(
            conn,
            &CreateDocumentInput {
                course_id: course.id.clone(),
                title: "教材".into(),
                file_path: doc_path.display().to_string(),
                file_type: Some("pdf".into()),
                page_count: Some(1),
            },
        )?;
        conn.execute(
            "INSERT INTO excerpts (id, document_id, page_number, excerpt_type, content_text,
                                   crop_image_path, rect_json, created_at, updated_at)
             VALUES ('ex-1', ?1, 2, 'image_crop', '摘录',
                     '/data/clips/clip-excerpt.png', '{\"x\":0,\"y\":0,\"w\":1,\"h\":1}', ?2, ?2)",
            rusqlite::params![doc.id, "2026-01-01T00:00:00.000Z"],
        )?;
        let names = collect_referenced_clip_names(conn)?;
        assert_eq!(
            names,
            vec![
                "clip-excerpt.png".to_string(),
                "clip-note.png".to_string()
            ],
            "notes + excerpts are scanned, deleted rows ignored, sorted & deduped"
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn ai_provider_configs_sync_across_devices_with_api_key() {
    use std::fs;
    let root = std::env::temp_dir().join(format!("nf-ai-sync-{}", Uuid::new_v4()));
    fs::create_dir_all(root.join("pc")).unwrap();
    fs::create_dir_all(root.join("pad")).unwrap();
    let pc_path = root.join("pc").join("noteforge.db");
    let pad_path = root.join("pad").join("noteforge.db");
    let pc = Database::open(&pc_path).expect("open pc");
    let pad = Database::open(&pad_path).expect("open pad");

    // PC: configure a provider and store its key in the local secret store.
    pc.with_conn(|conn| {
        conn.execute(
            "INSERT INTO ai_providers (id, name, provider_type, base_url, model, api_key_ref, extra_json, is_default, created_at, updated_at)
             VALUES ('prov-1', 'DeepSeek', 'openai_compatible', 'https://api.deepseek.com/v1', 'deepseek-chat', 'secret://sk-***', '{}', 1,
                     '2026-12-28T08:00:00.000Z', '2026-12-28T08:00:00.000Z')",
            [],
        )?;
        Ok(())
    })
    .unwrap();
    noteforge_lib::secrets::set_provider_secret(&pc_path, "prov-1", "sk-live-pc-key").unwrap();

    // Triggers log the insert into sync_changes as an ai_provider upsert and
    // the exported bundle carries the plaintext key for the peer.
    pc.with_conn(|conn| {
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sync_changes WHERE entity_type = 'ai_provider' AND entity_id = 'prov-1' AND op = 'upsert'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(count, 1, "insert trigger must log ai_provider upsert");
        let bundle = sync::export_sync_bundle(conn, None)?;
        assert_eq!(bundle.ai_providers.len(), 1);
        assert_eq!(bundle.ai_providers[0].api_key.as_deref(), Some("sk-live-pc-key"));
        Ok(())
    })
    .unwrap();

    // WebDAV-feed style transfer: feed bundle keeps ai_providers, peer merges
    // the row and stores the key in its own per-device secret store.
    let feed = pc.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let report = pad.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed, None)).unwrap();
    assert!(report.merge.changed_rows > 0);
    pad.with_conn(|conn| {
        let (name, model, is_default): (String, String, i64) = conn.query_row(
            "SELECT name, model, is_default FROM ai_providers WHERE id = 'prov-1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        assert_eq!((name.as_str(), model.as_str(), is_default), ("DeepSeek", "deepseek-chat", 1));
        Ok(())
    })
    .unwrap();
    assert_eq!(
        noteforge_lib::secrets::get_provider_secret(&pad_path, "prov-1").unwrap().as_deref(),
        Some("sk-live-pc-key"),
        "peer must be able to use the synced key without retyping it"
    );

    // LAN-bundle style full export/merge is idempotent (no rows rewritten).
    let pc_bundle = pc.with_conn(|conn| sync::export_sync_bundle(conn, None)).unwrap();
    let again = pad.with_conn(|conn| sync::import_sync_bundle(conn, &pc_bundle)).unwrap();
    assert_eq!(again.changed_rows, 0);

    // Deleting the provider on PC is logged, and the tombstone clears the
    // peer's row + secret key.
    pc.with_conn(|conn| {
        conn.execute(
            "UPDATE ai_providers SET deleted_at = '2026-12-29T00:00:00.000Z', updated_at = '2026-12-29T00:00:00.000Z' WHERE id = 'prov-1'",
            [],
        )?;
        Ok(())
    })
    .unwrap();
    noteforge_lib::secrets::delete_provider_secret(&pc_path, "prov-1").unwrap();
    let bundle2 = pc.with_conn(|conn| sync::export_sync_bundle(conn, None)).unwrap();
    assert_eq!(bundle2.ai_providers[0].api_key, None, "deleted providers never export keys");
    pad.with_conn(|conn| sync::import_sync_bundle(conn, &bundle2)).unwrap();
    pad.with_conn(|conn| {
        let deleted: Option<String> = conn.query_row(
            "SELECT deleted_at FROM ai_providers WHERE id = 'prov-1'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(deleted.as_deref(), Some("2026-12-29T00:00:00.000Z"));
        Ok(())
    })
    .unwrap();
    assert!(
        noteforge_lib::secrets::get_provider_secret(&pad_path, "prov-1").unwrap().is_none(),
        "tombstoned provider must drop the synced key on the peer"
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn lan_hub_enabled_preference_defaults_off_and_persists() {
    let db = Database::open_in_memory().expect("open db");
    assert!(!noteforge_lib::lan_sync::hub_enabled(&db), "hub must stay off by default");
    noteforge_lib::lan_sync::set_hub_enabled(&db, true);
    assert!(noteforge_lib::lan_sync::hub_enabled(&db), "explicit start is remembered");
    noteforge_lib::lan_sync::set_hub_enabled(&db, false);
    assert!(!noteforge_lib::lan_sync::hub_enabled(&db), "stopping clears the remembered flag");
}

/// 2026-12-31 事故回归：库里某行文本列混进非法 UTF-8（例如 sqlite3 命令行按 GBK 写入中文）时，
/// `export_sync_bundle` 不能整包报错——否则局域网 Hub 的 GET /noteforge/sync-bundle.json 直接 500，
/// 所有设备（手机/平板）的自动同步全部卡死。要求：跳过坏行、照常导出其余行，并带出警告。
#[test]
fn sync_bundle_export_skips_invalid_utf8_rows_and_reports_warnings() {
    let device = Database::open_in_memory().expect("open db");
    device
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("编码容错"))?;
            repo::create_note(conn, &note_input(&course.id, "好笔记", "正常正文"))?;
            let bad_note = repo::create_note(conn, &note_input(&course.id, "待损坏", "正常正文"))?;
            // GBK 编码的「测试」两字节，塞进 TEXT 列 → 非法 UTF-8。
            conn.execute(
                "UPDATE notes SET title = CAST(X'B2E2CAD4' AS TEXT) WHERE id = ?1",
                rusqlite::params![bad_note.id],
            )?;
            conn.execute(
                "INSERT INTO harness_tasks (id, course_id, title, question_md, payload_json, status, created_at, updated_at)
                 VALUES ('good-task', ?1, '正常任务', '题目', '[]', 'pending', '2026-12-31T09:00:00.000Z', '2026-12-31T09:00:00.000Z')",
                rusqlite::params![course.id],
            )?;
            conn.execute(
                "INSERT INTO harness_tasks (id, course_id, title, question_md, payload_json, status, created_at, updated_at)
                 VALUES ('bad-task', ?1, CAST(X'A1BECDAC' AS TEXT), '题目', '[]', 'pending', '2026-12-31T09:00:01.000Z', '2026-12-31T09:00:01.000Z')",
                rusqlite::params![course.id],
            )?;

            let bundle = sync::export_sync_bundle(conn, None)
                .expect("一行坏数据不能把整个同步包导出打成错误");

            let note_ids: Vec<&str> = bundle.notes.iter().map(|n| n.id.as_str()).collect();
            assert_eq!(note_ids.len(), 1, "坏笔记应被跳过，好笔记照常导出");
            assert_eq!(bundle.notes[0].title, "好笔记");

            let task_ids: Vec<&str> = bundle.harness_tasks.iter().map(|t| t.id.as_str()).collect();
            assert_eq!(task_ids, vec!["good-task"], "坏任务应被跳过，好任务照常导出");
            assert_eq!(bundle.harness_tasks[0].title, "正常任务");

            assert_eq!(bundle.export_warnings.len(), 2, "notes 与 harness_tasks 各一条警告");
            assert!(
                bundle.export_warnings.iter().any(|w| w.contains("harness_tasks") && w.contains("跳过 1 行")),
                "警告应指出表名与跳过行数：{:?}",
                bundle.export_warnings
            );
            assert!(
                bundle.export_warnings.iter().any(|w| w.contains("notes") && w.contains("跳过 1 行")),
                "警告应指出表名与跳过行数：{:?}",
                bundle.export_warnings
            );

            // 警告随同步包发出（camelCase），对端/前端可据此提示用户。
            let json = serde_json::to_value(&bundle).expect("bundle serializes");
            assert!(json.get("exportWarnings").and_then(|v| v.as_array()).is_some());
            assert_eq!(json["notes"].as_array().map(|a| a.len()), Some(1));
            Ok(())
        })
        .unwrap();
}

/// 干净数据库导出的同步包不带 exportWarnings 字段（老版本对端完全无感知，线格式保持兼容）。
#[test]
fn sync_bundle_export_omits_export_warnings_when_clean() {
    let device = Database::open_in_memory().expect("open db");
    device
        .with_conn(|conn| {
            let course = repo::create_course(conn, &course_input("干净库"))?;
            repo::create_note(conn, &note_input(&course.id, "笔记", "正文"))?;
            let bundle = sync::export_sync_bundle(conn, None)?;
            assert!(bundle.export_warnings.is_empty());
            let json = serde_json::to_string(&bundle).expect("serialize");
            assert!(!json.contains("exportWarnings"), "正常同步包不应出现 exportWarnings 字段");
            Ok(())
        })
        .unwrap();
}

/// 端到端复现：DB 里有非法 UTF-8 行时，局域网 Hub 的 GET /noteforge/sync-bundle.json 仍须 200 并返回其余数据。
#[test]
fn lan_hub_get_bundle_returns_200_even_with_invalid_utf8_row() {
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::Arc;
    use std::time::Duration;
    use noteforge_lib::lan_sync;

    let root = std::env::temp_dir().join(format!("nf-lan-badutf8-{}", Uuid::new_v4()));
    std::fs::create_dir_all(root.join("library")).unwrap();
    let db = Arc::new(Database::open(&root.join("noteforge.db")).unwrap());
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO harness_tasks (id, title, question_md, payload_json, status, created_at, updated_at)
             VALUES ('good-task', '正常任务', '题目', '[]', 'pending', '2026-12-31T09:00:00.000Z', '2026-12-31T09:00:00.000Z')",
            [],
        )?;
        conn.execute(
            "INSERT INTO harness_tasks (id, title, question_md, payload_json, status, created_at, updated_at)
             VALUES ('bad-task', CAST(X'A1BE' AS TEXT), '题目', '[]', 'pending', '2026-12-31T09:00:01.000Z', '2026-12-31T09:00:01.000Z')",
            [],
        )?;
        Ok(())
    })
    .unwrap();

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let server = lan_sync::spawn_server(
        listener,
        Arc::clone(&db),
        root.clone(),
        Arc::new(|_report| {}),
        "482915".to_string(),
    );

    let mut stream = TcpStream::connect(addr).expect("connect hub");
    stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let req = format!(
        "GET /noteforge/sync-bundle.json HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nX-NoteForge-Pairing: {}\r\n\r\n",
        server.pairing_code
    );
    stream.write_all(req.as_bytes()).unwrap();
    let mut response = Vec::new();
    stream.read_to_end(&mut response).unwrap();
    let split = response
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .expect("response header separator");
    let head = String::from_utf8_lossy(&response[..split]);
    let status: u16 = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse().ok())
        .expect("HTTP status");
    let body = &response[split + 4..];
    assert_eq!(
        status,
        200,
        "Hub 不应因单行坏编码返回 500：{}",
        String::from_utf8_lossy(body)
    );
    let json: serde_json::Value = serde_json::from_slice(body).expect("bundle json");
    let tasks = json["harnessTasks"].as_array().expect("harnessTasks array");
    let ids: Vec<&str> = tasks.iter().filter_map(|t| t["id"].as_str()).collect();
    assert_eq!(ids, vec!["good-task"], "坏行被跳过，好行照常下发");
    let warnings = json["exportWarnings"].as_array().expect("exportWarnings should be present");
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].as_str().unwrap_or("").contains("harness_tasks"));

    drop(stream);
    let _ = std::fs::remove_dir_all(&root);
}


// ---------------------------------------------------------------------------
// Sync v2 hardening regressions (Phase 1)
// ---------------------------------------------------------------------------

fn hardening_card(conn: &rusqlite::Connection, course_id: &str, front: &str, back: &str) -> AppResult<String> {
    let card = flashcards::create_flashcard(
        conn,
        &CreateFlashcardInput {
            course_id: course_id.to_string(),
            note_id: None,
            excerpt_id: None,
            front_md: front.to_string(),
            back_md: back.to_string(),
            source_type: Some("qa".into()),
            tags: Some(vec!["测试".into()]),
        },
    )?;
    Ok(card.id)
}

fn hardening_update_card(
    conn: &rusqlite::Connection,
    id: &str,
    front: &str,
    back: &str,
) -> AppResult<()> {
    use noteforge_lib::models::UpdateFlashcardInput;
    flashcards::update_flashcard(
        conn,
        &UpdateFlashcardInput {
            id: id.to_string(),
            front_md: front.to_string(),
            back_md: back.to_string(),
            tags: Some(vec!["测试".into()]),
        },
    )?;
    Ok(())
}

fn latest_change_for(conn: &rusqlite::Connection, entity_type: &str, entity_id: &str) -> AppResult<(String, i64, String)> {
    conn.query_row(
        "SELECT hlc, seq, op FROM sync_changes
          WHERE entity_type = ?1 AND entity_id = ?2
          ORDER BY seq DESC LIMIT 1",
        rusqlite::params![entity_type, entity_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .map_err(Into::into)
}

#[test]
fn sync_v2_hardening_self_echo_without_base_keeps_local_and_records_base() {
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let (mut course_id, mut card_id) = (String::new(), String::new());
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("回声课程"))?;
        course_id = course.id.clone();
        card_id = hardening_card(conn, &course.id, "front-v1", "back-v1")?;
        Ok(())
    })
    .unwrap();

    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let v1_hlc = feed_a
        .changes
        .iter()
        .find(|c| c.entity_type == "flashcard" && c.entity_id == card_id)
        .expect("v1 change")
        .hlc
        .clone();
    let a_device = feed_a.device_id.clone();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();

    // A edits its card to v2; B still holds v1 and relays A's old change back.
    a.with_conn(|conn| hardening_update_card(conn, &card_id, "front-v2", "back-v2")).unwrap();
    let (local_hlc_before, _, _) = a.with_conn(|conn| latest_change_for(conn, "flashcard", &card_id)).unwrap();
    let changes_before: i64 = a
        .with_conn(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();

    let feed_b = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let report = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None)).unwrap();
    assert_eq!(report.conflicts_detected, 0, "self echo must never be a conflict");
    assert_eq!(report.auto_merged_fields, 0);

    a.with_conn(|conn| {
        let back: String = conn.query_row(
            "SELECT back_md FROM flashcards WHERE id = ?1",
            rusqlite::params![card_id],
            |r| r.get(0),
        )?;
        assert_eq!(back, "back-v2", "historical self echo must not roll local back");
        let (hlc_after, _, _) = latest_change_for(conn, "flashcard", &card_id)?;
        assert_eq!(hlc_after, local_hlc_before, "echo must not emit a new local change");
        let changes_after: i64 =
            conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?;
        assert_eq!(changes_after, changes_before, "echo must not insert relay rows");
        let base_json: String = conn.query_row(
            "SELECT snapshot_json FROM sync_peer_bases
              WHERE peer_device_id = ?1 AND entity_type = 'flashcard' AND entity_id = ?2",
            rusqlite::params![feed_b.device_id, card_id],
            |r| r.get(0),
        )?;
        let base: serde_json::Value = serde_json::from_str(&base_json).unwrap();
        assert_eq!(base["backMd"], "back-v1", "base must record what the peer actually holds");
        let base_hlc: String = conn.query_row(
            "SELECT base_hlc FROM sync_peer_bases
              WHERE peer_device_id = ?1 AND entity_type = 'flashcard' AND entity_id = ?2",
            rusqlite::params![feed_b.device_id, card_id],
            |r| r.get(0),
        )?;
        assert_eq!(base_hlc, v1_hlc);
        let _ = (&a_device, &course_id);
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_hardening_self_echo_with_base_keeps_local() {
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let (mut course_id, mut card_id) = (String::new(), String::new());
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("回声课程二"))?;
        course_id = course.id.clone();
        card_id = hardening_card(conn, &course.id, "front-v1", "back-v1")?;
        Ok(())
    })
    .unwrap();
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let v1_hlc = feed_a
        .changes
        .iter()
        .find(|c| c.entity_type == "flashcard" && c.entity_id == card_id)
        .unwrap()
        .hlc
        .clone();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();
    let feed_b = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r1 = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None)).unwrap();
    assert_eq!(r1.conflicts_detected, 0);

    // Replay B's feed as if the cursor was lost after a local edit: this time a
    // base already exists, and the old echo must still be ignored.
    a.with_conn(|conn| {
        conn.execute(
            "UPDATE sync_peer_cursors SET last_seq = 0 WHERE peer_device_id = ?1",
            rusqlite::params![feed_b.device_id],
        )?;
        Ok(())
    })
    .unwrap();
    a.with_conn(|conn| hardening_update_card(conn, &card_id, "front-v2", "back-v2")).unwrap();
    let changes_before: i64 = a
        .with_conn(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    let r2 = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b, None)).unwrap();
    assert_eq!(r2.conflicts_detected, 0);
    a.with_conn(|conn| {
        let back: String = conn.query_row(
            "SELECT back_md FROM flashcards WHERE id = ?1",
            rusqlite::params![card_id],
            |r| r.get(0),
        )?;
        assert_eq!(back, "back-v2");
        let base_hlc: String = conn.query_row(
            "SELECT base_hlc FROM sync_peer_bases
              WHERE peer_device_id = ?1 AND entity_type = 'flashcard' AND entity_id = ?2",
            rusqlite::params![feed_b.device_id, card_id],
            |r| r.get(0),
        )?;
        assert_eq!(base_hlc, v1_hlc, "older echo must not regress base_hlc");
        let changes_after: i64 =
            conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?;
        assert_eq!(changes_after, changes_before);
        let _ = &course_id;
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_hardening_equal_updated_at_clock_skew_uses_hlc_and_honest_relay() {
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let (mut course_id, mut card_id) = (String::new(), String::new());
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("时钟课程"))?;
        course_id = course.id.clone();
        card_id = hardening_card(conn, &course.id, "front-v1", "back-v1")?;
        Ok(())
    })
    .unwrap();
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let a_device = feed_a.device_id.clone();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();

    a.with_conn(|conn| hardening_update_card(conn, &card_id, "front-v2", "back-v2")).unwrap();
    let (a_hlc, _, _) = a.with_conn(|conn| latest_change_for(conn, "flashcard", &card_id)).unwrap();
    let a_updated_at: String = a
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT updated_at FROM flashcards WHERE id = ?1",
                rusqlite::params![card_id],
                |r| r.get::<_, String>(0),
            )?)
        })
        .unwrap();
    // Make B's row look equally fresh by wall clock (old LWW with `>` rejects).
    b.with_conn(|conn| {
        sync_v2::set_suppress(conn, true)?;
        conn.execute(
            "UPDATE flashcards SET updated_at = ?2 WHERE id = ?1",
            rusqlite::params![card_id, a_updated_at],
        )?;
        sync_v2::set_suppress(conn, false)?;
        Ok(())
    })
    .unwrap();

    let feed_a2 = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let rb = b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a2, None)).unwrap();
    assert_eq!(rb.conflicts_detected, 0);
    b.with_conn(|conn| {
        let (back, updated_at): (String, String) = conn.query_row(
            "SELECT back_md, updated_at FROM flashcards WHERE id = ?1",
            rusqlite::params![card_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(back, "back-v2", "HLC newer remote must win even when updated_at ties");
        assert!(updated_at > a_updated_at, "adopted remote row must bump updated_at for old peers");
        let (hlc, _, op) = latest_change_for(conn, "flashcard", &card_id)?;
        assert_eq!(hlc, a_hlc, "B must relay A's original HLC verbatim");
        assert_eq!(op, "upsert");
        let dev: String = conn.query_row(
            "SELECT device_id FROM sync_changes WHERE entity_type='flashcard' AND entity_id=?1 ORDER BY seq DESC LIMIT 1",
            rusqlite::params![card_id],
            |r| r.get(0),
        )?;
        assert_eq!(dev, a_device);
        Ok(())
    })
    .unwrap();

    // A re-imports B's relay: same HLC + same content is confirmed as echo, no
    // new local change and no conflict.
    let feed_b2 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let changes_before: i64 = a
        .with_conn(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    let ra = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b2, None)).unwrap();
    assert_eq!(ra.conflicts_detected, 0);
    a.with_conn(|conn| {
        let back: String = conn.query_row(
            "SELECT back_md FROM flashcards WHERE id = ?1",
            rusqlite::params![card_id],
            |r| r.get(0),
        )?;
        assert_eq!(back, "back-v2");
        let changes_after: i64 =
            conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get::<_, i64>(0))?;
        assert_eq!(changes_after, changes_before, "confirmed echo must not create changes");
        let _ = &course_id;
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_hardening_three_way_merge_then_peer_offline_edits_do_not_rollback() {
    use std::time::Duration;
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let mut note_id = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("三方合并课程"))?;
        let n = repo::create_note(conn, &note_input(&course.id, "T0", "C0"))?;
        note_id = n.id.clone();
        Ok(())
    })
    .unwrap();
    // Shared baseline both ways.
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();
    let feed_b0 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b0, None)).unwrap();

    // A changes title, B changes content. A merges both fields into (T1, C1).
    a.with_conn(|conn| {
        repo::update_note(conn, &UpdateNoteInput { id: note_id.clone(), title: Some("T1".into()), content_md: Some("C0".into()), note_type: None, tags: None })?;
        Ok(())
    })
    .unwrap();
    std::thread::sleep(Duration::from_millis(12));
    b.with_conn(|conn| {
        repo::update_note(conn, &UpdateNoteInput { id: note_id.clone(), title: Some("T0".into()), content_md: Some("C1".into()), note_type: None, tags: None })?;
        Ok(())
    })
    .unwrap();
    let feed_b1 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let b1_hlc = feed_b1
        .changes
        .iter()
        .find(|c| c.entity_type == "note" && c.entity_id == note_id)
        .unwrap()
        .hlc
        .clone();
    let r1 = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b1, None)).unwrap();
    assert_eq!(r1.conflicts_detected, 0);
    a.with_conn(|conn| {
        let n = repo::get_note(conn, &note_id)?;
        assert_eq!((n.title.as_str(), n.content_md.as_str()), ("T1", "C1"));
        let base_json: String = conn.query_row(
            "SELECT snapshot_json FROM sync_peer_bases
              WHERE peer_device_id = ?1 AND entity_type = 'note' AND entity_id = ?2",
            rusqlite::params![feed_b1.device_id, note_id],
            |r| r.get(0),
        )?;
        let base_json: serde_json::Value = serde_json::from_str(&base_json).unwrap();
        assert_eq!(base_json["title"], "T0");
        assert_eq!(base_json["contentMd"], "C1", "base must be B's remote snapshot, not A's merged state");
        let base_hlc: String = conn.query_row(
            "SELECT base_hlc FROM sync_peer_bases
              WHERE peer_device_id = ?1 AND entity_type = 'note' AND entity_id = ?2",
            rusqlite::params![feed_b1.device_id, note_id],
            |r| r.get(0),
        )?;
        assert_eq!(base_hlc, b1_hlc);
        Ok(())
    })
    .unwrap();

    // B was offline during A's merge: it still holds (T0, C1) and edits C1 -> C2.
    std::thread::sleep(Duration::from_millis(12));
    b.with_conn(|conn| {
        repo::update_note(conn, &UpdateNoteInput { id: note_id.clone(), title: Some("T0".into()), content_md: Some("C2".into()), note_type: None, tags: None })?;
        Ok(())
    })
    .unwrap();
    let feed_b2 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r2 = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b2, None)).unwrap();
    assert_eq!(r2.conflicts_detected, 0, "B only touched content since the shared remote state");
    a.with_conn(|conn| {
        let n = repo::get_note(conn, &note_id)?;
        assert_eq!(n.title, "T1", "A's title edit must not be silently rolled back");
        assert_eq!(n.content_md, "C2");
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_hardening_real_concurrent_same_field_is_one_conflict() {
    use std::time::Duration;
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let mut note_id = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("真冲突课程"))?;
        let n = repo::create_note(conn, &note_input(&course.id, "真冲突", "原始正文"))?;
        note_id = n.id.clone();
        Ok(())
    })
    .unwrap();
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();
    let feed_b0 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b0, None)).unwrap();

    a.with_conn(|conn| {
        repo::update_note(conn, &UpdateNoteInput { id: note_id.clone(), title: None, content_md: Some("A 真改".into()), note_type: None, tags: None })?;
        Ok(())
    })
    .unwrap();
    std::thread::sleep(Duration::from_millis(15));
    b.with_conn(|conn| {
        repo::update_note(conn, &UpdateNoteInput { id: note_id.clone(), title: None, content_md: Some("B 真改".into()), note_type: None, tags: None })?;
        Ok(())
    })
    .unwrap();
    let feed_b1 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let ra = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b1, None)).unwrap();
    assert_eq!(ra.conflicts_detected, 1, "real concurrent edits on the same field still conflict");
    a.with_conn(|conn| {
        let conflicts = sync_v2::list_conflicts(conn)?;
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].entity_id, note_id);
        assert!(conflicts[0].fields.iter().any(|f| f == "contentMd"));
        sync_v2::resolve_conflict(conn, &conflicts[0].id, "local")?;
        assert_eq!(repo::get_note(conn, &note_id)?.content_md, "A 真改");
        assert!(sync_v2::list_conflicts(conn)?.is_empty());
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_hardening_purge_converges_with_zero_seq_growth() {
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let mut card_id = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("清理课程"))?;
        card_id = hardening_card(conn, &course.id, "front", "back")?;
        Ok(())
    })
    .unwrap();
    let feed_a0 = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a0, None)).unwrap();

    a.with_conn(|conn| {
        flashcards::delete_flashcard(conn, &card_id)?;
        recycle::purge_item(conn, "flashcard", &card_id)?;
        Ok(())
    })
    .unwrap();
    let feed_a1 = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let rb = b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a1, None)).unwrap();
    assert!(rb.purged >= 1);
    let b_seq_after = b
        .with_conn(|conn| Ok(conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    let a_seq_after = a
        .with_conn(|conn| Ok(conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    for _ in 0..3 {
        let fb = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
        let ra = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &fb, None)).unwrap();
        assert_eq!(ra.conflicts_detected, 0);
        let fa = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
        let rb2 = b.with_conn(|conn| sync_v2::import_sync_feed(conn, &fa, None)).unwrap();
        assert_eq!(rb2.conflicts_detected, 0);
    }
    let b_seq_final = b
        .with_conn(|conn| Ok(conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    let a_seq_final = a
        .with_conn(|conn| Ok(conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |r| r.get::<_, i64>(0))?))
        .unwrap();
    assert_eq!(b_seq_final, b_seq_after, "purge ping-pong must stop growing B's seq");
    assert_eq!(a_seq_final, a_seq_after, "purge echo must not append to A's seq");
    a.with_conn(|conn| {
        assert_eq!(latest_change_for(conn, "flashcard", &card_id)?.2, "purge");
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM flashcards WHERE id = ?1",
            rusqlite::params![card_id],
            |r| r.get(0),
        )?;
        assert_eq!(count, 0);
        Ok(())
    })
    .unwrap();
    b.with_conn(|conn| {
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM flashcards WHERE id = ?1",
            rusqlite::params![card_id],
            |r| r.get(0),
        )?;
        assert_eq!(count, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_hardening_stale_conflict_resolution_and_dismiss() {
    use std::time::Duration;
    let a = Database::open_in_memory().expect("open A");
    let b = Database::open_in_memory().expect("open B");
    let (mut course_id, mut card1) = (String::new(), String::new());
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("过期冲突课程"))?;
        course_id = course.id.clone();
        card1 = hardening_card(conn, &course.id, "front-v1", "back-v1")?;
        Ok(())
    })
    .unwrap();
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a, None)).unwrap();
    let feed_b0 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b0, None)).unwrap();

    a.with_conn(|conn| hardening_update_card(conn, &card1, "front-A", "back-A")).unwrap();
    std::thread::sleep(Duration::from_millis(15));
    b.with_conn(|conn| hardening_update_card(conn, &card1, "front-B", "back-B")).unwrap();
    let feed_b1 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b1, None)).unwrap();
    assert_eq!(r.conflicts_detected, 1);
    a.with_conn(|conn| hardening_update_card(conn, &card1, "front-v3", "back-v3")).unwrap();
    a.with_conn(|conn| {
        let conflicts = sync_v2::list_conflicts(conn)?;
        assert_eq!(conflicts.len(), 1);
        let res = sync_v2::resolve_conflict(conn, &conflicts[0].id, "local")?;
        assert!(res.message.contains("已被更新"), "stale resolution must be refused: {}", res.message);
        let back: String = conn.query_row(
            "SELECT back_md FROM flashcards WHERE id = ?1",
            rusqlite::params![card1],
            |r| r.get(0),
        )?;
        assert_eq!(back, "back-v3", "stale snapshot must never overwrite newer content");
        assert!(sync_v2::list_conflicts(conn)?.is_empty());
        Ok(())
    })
    .unwrap();

    // Two more conflicts: dismiss one individually, the other via batch dismiss-all.
    let (mut card2, mut card3) = (String::new(), String::new());
    a.with_conn(|conn| {
        card2 = hardening_card(conn, &course_id, "f2-v1", "b2-v1")?;
        card3 = hardening_card(conn, &course_id, "f3-v1", "b3-v1")?;
        Ok(())
    })
    .unwrap();
    let feed_a2 = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    b.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_a2, None)).unwrap();
    let feed_b2 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b2, None)).unwrap();
    a.with_conn(|conn| {
        hardening_update_card(conn, &card2, "f2-A", "b2-A")?;
        hardening_update_card(conn, &card3, "f3-A", "b3-A")?;
        Ok(())
    })
    .unwrap();
    std::thread::sleep(Duration::from_millis(15));
    b.with_conn(|conn| {
        hardening_update_card(conn, &card2, "f2-B", "b2-B")?;
        hardening_update_card(conn, &card3, "f3-B", "b3-B")?;
        Ok(())
    })
    .unwrap();
    let feed_b3 = b.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let r3 = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &feed_b3, None)).unwrap();
    assert_eq!(r3.conflicts_detected, 2);
    a.with_conn(|conn| {
        let conflicts = sync_v2::list_conflicts(conn)?;
        assert_eq!(conflicts.len(), 2);
        let c2 = conflicts.iter().find(|c| c.entity_id == card2).expect("card2 conflict");
        let c3 = conflicts.iter().find(|c| c.entity_id == card3).expect("card3 conflict");
        let before2: String = conn.query_row("SELECT back_md FROM flashcards WHERE id = ?1", rusqlite::params![card2], |r| r.get(0))?;
        let res = sync_v2::dismiss_conflict(conn, &c2.id)?;
        assert_eq!(res.status, "dismissed");
        let closed = sync_v2::dismiss_all_conflicts(conn)?;
        assert_eq!(closed, 1);
        assert!(sync_v2::list_conflicts(conn)?.is_empty());
        let after2: String = conn.query_row("SELECT back_md FROM flashcards WHERE id = ?1", rusqlite::params![card2], |r| r.get(0))?;
        assert_eq!(after2, before2, "dismiss must keep current content untouched");
        let _ = c3;
        Ok(())
    })
    .unwrap();
}

#[test]
fn sync_v2_hardening_same_hlc_content_mismatch_is_healed_not_applied() {
    use std::time::Duration;
    let a = Database::open_in_memory().expect("open A");
    let mut course_id = String::new();
    let mut note_id = String::new();
    let mut created_updated_at = String::new();
    a.with_conn(|conn| {
        let course = repo::create_course(conn, &course_input("同 HLC 课程"))?;
        course_id = course.id.clone();
        let n = repo::create_note(conn, &note_input(&course.id, "正确标题", "正确内容"))?;
        note_id = n.id.clone();
        created_updated_at = n.updated_at.clone();
        Ok(())
    })
    .unwrap();
    let feed_a = a.with_conn(|conn| sync_v2::export_sync_feed(conn)).unwrap();
    let old_hlc = feed_a
        .changes
        .iter()
        .find(|c| c.entity_type == "note" && c.entity_id == note_id)
        .expect("note change")
        .hlc
        .clone();

    // An old/buggy peer echoes the same HLC but with stale content.
    let mut forged = feed_a.clone();
    forged.device_id = "old-peer-device".into();
    forged.latest_seq += 100;
    for n in &mut forged.bundle.notes {
        if n.id == note_id {
            n.title = "旧标题".into();
            n.content_md = "旧内容".into();
        }
    }
    std::thread::sleep(Duration::from_millis(5));
    let report = a.with_conn(|conn| sync_v2::import_sync_feed(conn, &forged, None)).unwrap();
    assert_eq!(report.conflicts_detected, 0);
    a.with_conn(|conn| {
        let (title, content, updated_at): (String, String, String) = conn.query_row(
            "SELECT title, content_md, updated_at FROM notes WHERE id = ?1",
            rusqlite::params![note_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        assert_eq!(title, "正确标题");
        assert_eq!(content, "正确内容", "same-HLC mismatch must not overwrite local content");
        assert!(updated_at > created_updated_at, "heal must refresh updated_at for old peers");
        let (new_hlc, _, _) = latest_change_for(conn, "note", &note_id)?;
        assert!(new_hlc > old_hlc, "heal must issue a fresh local HLC");
        let base_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sync_peer_bases
              WHERE peer_device_id = 'old-peer-device' AND entity_type = 'note' AND entity_id = ?1",
            rusqlite::params![note_id],
            |r| r.get(0),
        )?;
        assert_eq!(base_count, 0, "same-HLC mismatch must not advance base");
        let _ = &course_id;
        Ok(())
    })
    .unwrap();
}
