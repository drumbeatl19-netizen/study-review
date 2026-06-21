const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildCourseOptions,
  classifyQuestionType,
  applyAuditRecord,
  createAuditRecord,
  filterQuestionsByCourse,
  matchConceptLinksForQuestion,
  getQuestionCourseKey,
  parseQuestionSet,
  getAnswerInputPolicy,
  inferCourseRoot,
  isPriorityQuestion,
  normalizeConceptTitleFromPath,
  summarizeReviewProgress,
  scheduleNextReview,
  summarizeQuestionAudit,
  updateQuestionState,
} = require("../src/core");

const sampleQuestionSet = `---
type: question_set
course: 语言学概论
topic: 语音
source: 语言学概论-试题及答案.doc
---

# QB02 语音

## 简答题

### 归纳音位应遵循哪些原则？
^q-ling-phoneme-001

> [!answer]- 答题要点
> 对立原则、互补原则和语音相似原则。
> 参见 [[../02_概念/C102_音位归纳原则]]。

### 什么是非音质音位？有哪些类型？

> [!answer]- 答题要点
> 利用音高、音强或音长区别意义的音位，包括调位、重位和时位。
`;

test("parseQuestionSet extracts frontmatter, prompts, stable ids, answers, and concept links", () => {
  const parsed = parseQuestionSet(sampleQuestionSet, "01_Courses/语言学概论/03_题库/QB02_语音.md");

  assert.equal(parsed.course, "语言学概论");
  assert.equal(parsed.topic, "语音");
  assert.equal(parsed.source, "语言学概论-试题及答案.doc");
  assert.equal(parsed.questions.length, 2);

  assert.deepEqual(
    {
      id: parsed.questions[0].id,
      prompt: parsed.questions[0].prompt,
      type: parsed.questions[0].type,
      filePath: parsed.questions[0].filePath,
      source: parsed.questions[0].source,
      concepts: parsed.questions[0].concepts,
    },
    {
      id: "q-ling-phoneme-001",
      prompt: "归纳音位应遵循哪些原则？",
      type: "简答题",
      filePath: "01_Courses/语言学概论/03_题库/QB02_语音.md",
      source: "语言学概论-试题及答案.doc",
      concepts: ["../02_概念/C102_音位归纳原则"],
    },
  );
  assert.match(parsed.questions[0].answer, /对立原则、互补原则和语音相似原则/);

  assert.equal(parsed.questions[1].id, "01-courses-yu-yan-xue-gai-lun-03-ti-ku-qb02-yu-yin-md-2");
});

test("parseQuestionSet extracts choice options and removes generated ids from the visible prompt", () => {
  const parsed = parseQuestionSet(`---
type: question_set
course: 测试课程
---

## 单项选择题

### QF01-0059｜国家一切权力属于( )。
^q-test-choice

**题目**：
国家一切权力属于( )。
A . 人民
B . 公民
C . 群众
D . 国家组织

> [!answer]- 参考答案
> A
`, "01_Courses/测试课程/03_题库/QF01.md");

  assert.equal(parsed.questions[0].prompt, "国家一切权力属于( )。");
  assert.equal(parsed.questions[0].type, "单项选择题");
  assert.equal(parsed.questions[0].kind, "single_choice");
  assert.deepEqual(parsed.questions[0].answerKeys, ["A"]);
  assert.deepEqual(parsed.questions[0].options, [
    { key: "A", text: "人民" },
    { key: "B", text: "公民" },
    { key: "C", text: "群众" },
    { key: "D", text: "国家组织" },
  ]);
});

test("parseQuestionSet supports inline options and bracketed answer labels", () => {
  const parsed = parseQuestionSet(`---
type: question_set
course: 测试课程
---

## 单项选择题
### QF01-0001｜连续选项示例
^q-inline-choice

**题目**：
我们一切路线、方针、政策的制定仍应牢牢立足（ ）这个最大实际。A.主要矛盾B.基本国情C.社会性质D.根本制度

> [!answer]- 参考答案
> 【答案】B
> 【解析】社会主义初级阶段是最大实际。
`, "01_Courses/测试课程/03_题库/QF01.md");

  assert.equal(parsed.questions[0].prompt, "我们一切路线、方针、政策的制定仍应牢牢立足（ ）这个最大实际。");
  assert.deepEqual(parsed.questions[0].answerKeys, ["B"]);
  assert.deepEqual(parsed.questions[0].options, [
    { key: "A", text: "主要矛盾" },
    { key: "B", text: "基本国情" },
    { key: "C", text: "社会性质" },
    { key: "D", text: "根本制度" },
  ]);
});

test("classifyQuestionType extracts compact multi-answer keys before explanation text", () => {
  const result = classifyQuestionType(
    "单项选择题",
    [
      { key: "A", text: "教育体系" },
      { key: "B", text: "就业战略" },
      { key: "C", text: "收入分配" },
      { key: "D", text: "社会保障" },
    ],
    "ABCD  关联知识点：[[民生]]",
    "提高保障和改善民生水平，应该做到（ ）",
  );

  assert.equal(result.kind, "multiple_choice");
  assert.deepEqual(result.answerKeys, ["A", "B", "C", "D"]);
});

test("parseQuestionSet supports compact CJK options without punctuation", () => {
  const parsed = parseQuestionSet(`---
type: question_set
course: 测试课程
---

## 单项选择题
### QF01-0002｜紧凑选项示例
^q-compact-choice

**题目**：
提高保障和改善民生水平，应该做到（ ）
A建设高质量教育体系
B实施就业优先战略
C优化收入分配结构
D健全多层次社会保障体系

> [!answer]- 参考答案
> ABCD
`, "01_Courses/测试课程/03_题库/QF01.md");

  assert.equal(parsed.questions[0].kind, "multiple_choice");
  assert.deepEqual(parsed.questions[0].answerKeys, ["A", "B", "C", "D"]);
  assert.deepEqual(parsed.questions[0].options.map((option) => option.key), ["A", "B", "C", "D"]);
});

test("classifyQuestionType corrects mixed sections only when answer evidence is reliable", () => {
  assert.deepEqual(
    classifyQuestionType("单项选择题", [{ key: "A", text: "甲" }, { key: "B", text: "乙" }], "AB", "请选择"),
    {
      kind: "multiple_choice",
      label: "多项选择题",
      answerKeys: ["A", "B"],
      corrected: true,
      needsReview: false,
      warnings: ["已根据选项与答案将原题型“单项选择题”纠正为“多项选择题”。"],
    },
  );

  const uncertain = classifyQuestionType("填空（20分）", [{ key: "A", text: "例一" }, { key: "B", text: "例二" }], "原资料未附标准答案", "分析例句");
  assert.equal(uncertain.kind, "fill_blank");
  assert.equal(uncertain.corrected, false);
  assert.equal(uncertain.needsReview, true);
  assert.equal(uncertain.warnings.length, 1);
});

test("audit records verify questions and can override parsed question types", () => {
  const question = {
    id: "q-audit-001",
    type: "单项选择题（选项缺失）",
    kind: "single_choice_missing",
    needsReview: true,
    warnings: ["题目标注为选择题，但未解析到完整选项。"],
  };

  const verified = applyAuditRecord(question, createAuditRecord(question, { note: "原资料无选项，保留为缺项题。" }));
  assert.equal(verified.needsReview, false);
  assert.equal(verified.auditStatus, "verified");
  assert.equal(summarizeQuestionAudit([verified]).warnings, 0);
  assert.equal(summarizeQuestionAudit([verified]).verified, 1);

  const overridden = applyAuditRecord(question, createAuditRecord(question, { overrideKind: "fill_blank", note: "括号为填空，不是选择题。" }));
  assert.equal(overridden.kind, "fill_blank");
  assert.equal(overridden.type, "填空题");
  assert.equal(overridden.needsReview, false);
  assert.equal(overridden.typeOverridden, true);
  assert.equal(summarizeQuestionAudit([overridden]).overridden, 1);
});

test("getAnswerInputPolicy keeps daily practice optional but strongly guides focus, error, and exam modes", () => {
  assert.deepEqual(getAnswerInputPolicy("practice"), {
    required: false,
    emphasis: "optional",
    message: "可先在心里作答；输入答案可帮助复盘。",
  });

  assert.deepEqual(getAnswerInputPolicy("review"), {
    required: false,
    emphasis: "strong",
    message: "这是错题或到期复习，建议输入完整答案后再看解析。",
  });

  assert.deepEqual(getAnswerInputPolicy("focus"), {
    required: false,
    emphasis: "strong",
    message: "重点题库用于紧急复习，强烈建议输入完整答案后再看解析。",
  });

  assert.deepEqual(getAnswerInputPolicy("exam"), {
    required: false,
    emphasis: "strong",
    message: "模拟考试建议输入完整答案；提交前不显示参考答案。",
  });

  assert.deepEqual(getAnswerInputPolicy("exam", "multiple_choice"), {
    required: false,
    emphasis: "strong",
    message: "模拟考试请先选择答案；提交前不显示参考答案。",
  });
});

test("course helpers build course choices and filter a scoped question bank", () => {
  const questions = [
    {
      id: "ling-1",
      course: "语言学概论",
      filePath: "01_Courses/语言学概论/03_题库/QB01.md",
    },
    {
      id: "ling-2",
      course: "语言学概论",
      filePath: "01_Courses/语言学概论/03_题库/QB02.md",
    },
    {
      id: "eng-1",
      course: "",
      filePath: "01_Courses/英语/03_题库/QB01.md",
    },
  ];

  assert.equal(inferCourseRoot("01_Courses/英语/03_题库/QB01.md", "01_Courses"), "01_Courses/英语");
  assert.equal(getQuestionCourseKey(questions[2], "01_Courses"), "英语");
  assert.deepEqual(buildCourseOptions(questions, "01_Courses"), [
    { value: "英语", label: "英语", count: 1 },
    { value: "语言学概论", label: "语言学概论", count: 2 },
  ]);
  assert.deepEqual(filterQuestionsByCourse(questions, "语言学概论", "01_Courses").map((question) => question.id), ["ling-1", "ling-2"]);
  assert.deepEqual(filterQuestionsByCourse(questions, "", "01_Courses").map((question) => question.id), ["ling-1", "ling-2", "eng-1"]);
});

test("scheduleNextReview maps ratings to transparent review intervals", () => {
  const today = "2026-06-14";

  assert.equal(scheduleNextReview("forgot", today, 3), "2026-06-15");
  assert.equal(scheduleNextReview("hard", today, 3), "2026-06-16");
  assert.equal(scheduleNextReview("basic", today, 3), "2026-06-18");
  assert.equal(scheduleNextReview("easy", today, 3), "2026-06-21");
  assert.equal(scheduleNextReview("easy", today, 3, 2), "2026-06-29");
  assert.equal(scheduleNextReview("easy", today, 3, 3), "2026-07-14");
});

test("updateQuestionState records attempts, error types, answers, streaks, and due date", () => {
  const next = updateQuestionState(
    {
      questionId: "q-ling-phoneme-001",
      stage: 2,
      attempts: 1,
      correctStreak: 0,
      errorCount: 1,
      focus: true,
    },
    {
      rating: "basic",
      mode: "review",
      answeredAt: "2026-06-14",
      userAnswer: "对立原则、互补原则，漏了语音相似原则。",
      errorTypes: ["表达不完整"],
    },
  );

  assert.equal(next.questionId, "q-ling-phoneme-001");
  assert.equal(next.focus, true);
  assert.equal(next.starred, true);
  assert.equal(next.status, "wrong");
  assert.equal(next.practiceCount, 2);
  assert.equal(next.wrongCount, 2);
  assert.equal(next.stage, 3);
  assert.equal(next.attempts, 2);
  assert.equal(next.correctStreak, 0);
  assert.equal(next.errorCount, 2);
  assert.equal(next.lastRating, "basic");
  assert.equal(next.lastMode, "review");
  assert.equal(next.lastAnswer, "对立原则、互补原则，漏了语音相似原则。");
  assert.deepEqual(next.errorTypes, ["表达不完整"]);
  assert.equal(next.lastReviewedAt, "2026-06-14");
  assert.equal(next.nextReviewAt, "2026-06-18");
  assert.equal(next.due, "2026-06-18");
});

test("updateQuestionState lowers stage and increments error count for forgotten answers", () => {
  const next = updateQuestionState(
    {
      questionId: "q-ling-phoneme-001",
      stage: 4,
      attempts: 2,
      correctStreak: 2,
      errorCount: 0,
    },
    {
      rating: "forgot",
      mode: "exam",
      answeredAt: "2026-06-14",
      userAnswer: "",
      errorTypes: ["记忆遗漏"],
    },
  );

  assert.equal(next.stage, 1);
  assert.equal(next.status, "forgot");
  assert.equal(next.practiceCount, 3);
  assert.equal(next.wrongCount, 1);
  assert.equal(next.correctStreak, 0);
  assert.equal(next.errorCount, 1);
  assert.equal(next.due, "2026-06-15");
});

test("updateQuestionState extends easy streaks to 15 and 30 day reviews", () => {
  const secondEasy = updateQuestionState(
    {
      questionId: "q-easy-001",
      status: "easy",
      practiceCount: 1,
      easyStreak: 1,
      nextReviewAt: "2026-06-21",
    },
    {
      rating: "easy",
      answeredAt: "2026-06-14",
    },
  );

  assert.equal(secondEasy.status, "easy");
  assert.equal(secondEasy.easyStreak, 2);
  assert.equal(secondEasy.nextReviewAt, "2026-06-29");

  const thirdEasy = updateQuestionState(secondEasy, {
    rating: "easy",
    answeredAt: "2026-06-29",
  });

  assert.equal(thirdEasy.easyStreak, 3);
  assert.equal(thirdEasy.nextReviewAt, "2026-07-29");
});

test("summarizeReviewProgress follows the dashboard progress rules", () => {
  const questions = [
    { id: "q-new", course: "A" },
    { id: "q-good", course: "A" },
    { id: "q-easy", course: "A" },
    { id: "q-hard", course: "A" },
    { id: "q-due", course: "A" },
  ];
  const states = {
    "q-new": { questionId: "q-new", status: "new", practiceCount: 0 },
    "q-good": { questionId: "q-good", status: "good", practiceCount: 1, nextReviewAt: "2026-06-22" },
    "q-easy": { questionId: "q-easy", status: "easy", practiceCount: 2, nextReviewAt: "2026-06-22" },
    "q-hard": { questionId: "q-hard", status: "hard", practiceCount: 1, wrongCount: 1, nextReviewAt: "2026-06-16" },
    "q-due": { questionId: "q-due", status: "good", practiceCount: 1, nextReviewAt: "2026-06-14" },
  };

  assert.deepEqual(summarizeReviewProgress(questions, states, "2026-06-14"), {
    total: 5,
    practiced: 4,
    mastered: 2,
    pending: 2,
    unstarted: 1,
    percent: 80,
  });
});

test("focus helpers preserve manual focus and frontmatter priority", () => {
  assert.equal(isPriorityQuestion({ priority: "重点" }, { focus: false }), true);
  assert.equal(isPriorityQuestion({ priority: "" }, { focus: true }), true);
  assert.equal(isPriorityQuestion({ priority: "" }, { focus: false }), false);
});

test("matchConceptLinksForQuestion adds same-course concept note links without losing explicit links", () => {
  const question = {
    id: "q-classic-001",
    prompt: "什么是六书？",
    answer: "六书包括象形、指事、会意、形声等。参见 [[已有链接]]。",
    concepts: ["已有链接"],
    course: "古代汉语（二）",
    filePath: "01_Courses/古代汉语（二）/03_题库/QF01.md",
  };
  const concepts = [
    {
      title: "六书",
      aliases: ["六书理论"],
      path: "01_Courses/古代汉语（二）/02_概念/C025_六书.md",
      course: "古代汉语（二）",
    },
    {
      title: "音位",
      aliases: [],
      path: "01_Courses/语言学概论/02_概念/C102_音位.md",
      course: "语言学概论",
    },
  ];

  assert.equal(normalizeConceptTitleFromPath("01_Courses/古代汉语（二）/02_概念/C025_六书.md"), "六书");
  assert.deepEqual(matchConceptLinksForQuestion(question, concepts, "01_Courses"), [
    "已有链接",
    "01_Courses/古代汉语（二）/02_概念/C025_六书",
  ]);
});
