# 开源词书（CET4 / CET6 / 考研英语）

这三本词书来自开源项目 [KyleBing/english-vocabulary](https://github.com/KyleBing/english-vocabulary)（BSD-3-Clause，见 `LICENSE-KyleBing-english-vocabulary.txt`）的 `full_line_jsonl/sentence/正序/` 词表，已转换成 NoteForge 词表导入格式（`word,meaning,phonetic,example,tags`）。

| 文件 | 词数 | 说明 |
| --- | ---: | --- |
| `wordbooks_merged.csv` | 7,176 | 三本书合并去重（已录入 NoteForge 单词本的实际内容） |
| `CET4_wordbook.csv` | 4,544 | 大学英语四级 |
| `CET6_wordbook.csv` | 3,991 | 大学英语六级 |
| `Kaoyan_wordbook.csv` | 5,047 | 考研英语 |

## 清洗规则

- 同一单词的多条来源记录合并为一张卡；音标取美式（没有则用英式），例句取第一条双语例句。
- 释义**每个词性一行**（`n.` / `v.` / `adj.` / `adv.` …，`vt`/`vi` 归入 `v`，复合词性写成 `n/v.`）；同一词性下把所有来源的释义拆成单条、去重后用「；」连接，不再重复堆叠。
- 清掉源数据噪点：末尾孤立的拉丁字母（「军队的 A」）、`<英俚>` 这类尖括号标签改成 `[英俚]`、只剩符号的条目。
- `meaning` 列里换行（`\n`）就是词性分隔，NoteForge 背单词时会按词性分行显示。
- `tags` 列是该词所属的词书标签（`CET4` / `CET6` / `考研英语`，分号分隔）。

## 词书重叠说明

三本词书按单词去重后合并为 7,176 个唯一单词；其中不少单词同时属于多本词书，合并后的每张卡带有全部所属词书标签，所以按任一词书筛选都得到该书的完整词表：

| 词书 | 词数（去重后） |
| --- | ---: |
| CET4 | 4,544 |
| CET6 | 3,991 |
| 考研英语 | 5,047 |

（同一单词会在多本词书中出现，所以三本相加大于 7,176。）

## 常见度词频分档（英文精读生词判定用）

`src/lib/wordFrequencyData.ts` 是英文精读「生词」判定用的懒加载词频分档数据（不进主包，打开英文精读时异步加载）：

- 来源：[hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords) 的 `content/2018/en/en_50k.txt`（基于 OpenSubtitles 的英语词频表）。
- 许可：词频内容为 **CC BY-SA 4.0**，见 `LICENSE-FrequencyWords-OpenSubtitles.txt`；NoteForge 仅保留排名前 15,000 的纯字母单词并按排名分成 5 档（1–1000 / 1001–2000 / 2001–4000 / 4001–8000 / 8001–15000），不在表内的词按「15000 以外/未收录」档处理。
- 用途：结合单词本里已复习词的掌握情况估计用户词汇水平，把未学过的词按档位推断为熟词或生词（不按「是否在单词本」判定）。
