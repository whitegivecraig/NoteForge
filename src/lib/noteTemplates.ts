import type { NoteType } from "./api";

export interface NoteTemplate {
  id: "cornell" | "mistake" | "lab" | "paper";
  label: string;
  description: string;
  noteType: Exclude<NoteType, "handwriting">;
  defaultTitle: string;
  defaultTags: string[];
  contentMd: string;
}

export const NOTE_TEMPLATES: readonly NoteTemplate[] = [
  {
    id: "cornell",
    label: "康奈尔笔记",
    description: "线索提问 + 课堂笔记 + 课后总结",
    noteType: "note",
    defaultTitle: "课堂笔记：",
    defaultTags: ["康奈尔"],
    contentMd: [
      "## 核心问题与线索",
      "- 本节最核心的概念/定理是什么？",
      "- 容易混淆的边界条件：==在这里填写要点==",
      "",
      "## 详细记录",
      "- 定义 / 公式：",
      "$$",
      "",
      "$$",
      "- 例题与推导：",
      "",
      "## 课后总结（三句话概括）",
      "1. ",
      "2. ",
      "3. ",
    ].join("\n"),
  },
  {
    id: "mistake",
    label: "错题复盘",
    description: "题干 + 错误思路 + 正解与防坑要点",
    noteType: "mistake",
    defaultTitle: "错题：",
    defaultTags: ["错题复盘"],
    contentMd: [
      "## 题目",
      "",
      "",
      "## 当时的错误思路",
      "- 卡壳/做错的地方：",
      "",
      "## 正确解法",
      "1. 关键突破口：==填写关键一步==",
      "2. 完整推导：",
      "",
      "## 举一反三 / 防坑提醒",
      "- [ ] 3 天后遮住答案独立重做一遍",
    ].join("\n"),
  },
  {
    id: "lab",
    label: "实验报告",
    description: "目的 + 环境/步骤 + 数据与结论",
    noteType: "outline",
    defaultTitle: "实验报告：",
    defaultTags: ["实验报告"],
    contentMd: [
      "## 实验目的",
      "- ",
      "",
      "## 实验环境与原理",
      "- 工具 / 仪器：",
      "- 核心原理：",
      "",
      "## 实验步骤与记录",
      "| 组别 | 输入 / 条件 | 观测结果 | 备注 |",
      "| --- | --- | --- | --- |",
      "| 1 |  |  |  |",
      "",
      "## 问题分析与结论",
      "- 误差来源：",
      "- 结论：",
    ].join("\n"),
  },
  {
    id: "paper",
    label: "论文精读",
    description: "研究问题 + 核心方法 + 启发与疑问",
    noteType: "summary",
    defaultTitle: "论文精读：",
    defaultTags: ["论文精读"],
    contentMd: [
      "## 基本信息",
      "- 作者 / 会议 / 年份：",
      "- 一句话总结核心贡献：",
      "",
      "## 研究问题与现有不足",
      "- ",
      "",
      "## 核心方法",
      "1. ",
      "2. ",
      "",
      "## 实验结论与局限",
      "- 关键指标：",
      "- 局限与可改进方向：",
      "",
      "## 个人启发",
      "- ",
    ].join("\n"),
  },
];

export function getNoteTemplate(id: NoteTemplate["id"]): NoteTemplate | undefined {
  return NOTE_TEMPLATES.find((t) => t.id === id);
}
