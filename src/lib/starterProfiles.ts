export type StarterProfileId = "undergrad" | "kaoyan" | "research";

export interface StarterProfile {
  id: StarterProfileId;
  emoji: string;
  label: string;
  shortLabel: string;
  description: string;
  courseNames: string[];
}

export interface ExistingCourseLike {
  name?: string | null;
}

/** v2.0 Batch 4：空库首屏「10 秒一键开局」场景模板（仅课程空间名称，不含任何版权内容） */
export const STARTER_PROFILES: StarterProfile[] = [
  {
    id: "undergrad",
    emoji: "🎓",
    label: "大学本科",
    shortLabel: "本科",
    description: "高数 / 线代 / 大英 / 专业课，覆盖大一到大三常见课表",
    courseNames: ["高等数学", "线性代数", "大学英语", "专业核心课"],
  },
  {
    id: "kaoyan",
    emoji: "🔥",
    label: "考研冲刺",
    shortLabel: "考研",
    description: "数学 / 英语 / 政治 / 专业课，四门一条线推进复习",
    courseNames: ["考研数学", "考研英语", "考研政治", "专业课"],
  },
  {
    id: "research",
    emoji: "💻",
    label: "科研与自学",
    shortLabel: "科研与自学",
    description: "论文精读 / 编程算法 / 通识读书，适合科研与自主提升",
    courseNames: ["英文论文精读", "编程与算法", "读书与通识"],
  },
];

export function getStarterProfile(profileId: string): StarterProfile | undefined {
  return STARTER_PROFILES.find((profile) => profile.id === profileId);
}

function normalizeCourseKey(name: string): string {
  return name.replace(/\s+/g, "").toLowerCase();
}

/** 暴露给测试 / 调用方：课程名去重键（忽略大小写与全部空白） */
export function normalizeStarterCourseKey(name: string): string {
  return normalizeCourseKey(name);
}

function existingCourseName(course: ExistingCourseLike | string): string {
  if (typeof course === "string") return course;
  return typeof course?.name === "string" ? course.name : "";
}

/**
 * 计算某场景模板还缺少哪些课程：跳过已有同名课程（忽略大小写与空白），
 * 只返回需要新建的课程名称，按模板顺序去重。
 */
export function planStarterCourses(
  profileId: string,
  existingCourses: ReadonlyArray<ExistingCourseLike | string> | null | undefined,
): string[] {
  const profile = getStarterProfile(profileId);
  if (!profile) return [];
  const existingKeys = new Set<string>();
  for (const course of existingCourses ?? []) {
    const key = normalizeCourseKey(existingCourseName(course));
    if (key) existingKeys.add(key);
  }
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const rawName of profile.courseNames) {
    const name = rawName.trim();
    const key = normalizeCourseKey(name);
    if (!key || seen.has(key) || existingKeys.has(key)) continue;
    seen.add(key);
    missing.push(name);
  }
  return missing;
}