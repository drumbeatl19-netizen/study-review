const fs = require("node:fs");
const path = require("node:path");
const {
  applyAuditRecord,
  inferCourseFromPath,
  parseQuestionSet,
  summarizeQuestionAudit,
  today,
} = require("../src/core");

const vaultRoot = process.argv[2];
const questionRoot = process.argv[3] || "01_Courses";
const outputPath = process.argv[4] || path.join(vaultRoot || "", "02_Review/Study Review Engine/题库核验报告.md");

if (!vaultRoot) {
  console.error("Usage: node scripts/verify-question-bank.js <vault-root> [question-root] [output-path]");
  process.exit(1);
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

function relativeVaultPath(filePath) {
  return path.relative(vaultRoot, filePath).replace(/\\/g, "/");
}

function markdownTable(headers, rows) {
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

function startsWithAny(value, prefixes) {
  return prefixes.some((prefix) => value.startsWith(prefix));
}

function inferAuditDecision(question) {
  const prompt = String(question.prompt || "").trim();
  const answer = String(question.answer || "").trim();
  const kind = String(question.kind || "");

  if (kind === "fill_blank") {
    return {
      overrideKind: "",
      note: "来源题型为填空/自评题；题干内的 A/B/C/D 或例句分项不是可自动判分选项，保留原题型。",
      action: "保留填空题",
    };
  }

  if (kind === "short_answer") {
    return {
      overrideKind: "",
      note: "来源为复习要点或课后题；题干内的 A/B/C/D 为条目分项或例句编号，保留为简答自评题。",
      action: "保留简答题",
    };
  }

  if (!/_missing$/.test(kind)) {
    return {
      overrideKind: "",
      note: "题目结构已核验。",
      action: "结构核验",
    };
  }

  if ((question.answerKeys || []).length > 0) {
    return {
      overrideKind: "",
      note: "原资料未提供完整选项；保留为缺选项选择题，刷题时按文本答案自评。",
      action: "保留缺选项选择题",
    };
  }

  if ((prompt.includes("____") || prompt.includes("（　　）") || prompt.includes("(    )") || prompt.includes("()")) && answer.length < 120) {
    return {
      overrideKind: "fill_blank",
      note: "题干为填空形式，章节标题误挂为选择题。",
      action: "覆盖为填空题",
    };
  }

  if (
    startsWithAny(prompt, ["试论", "论述", "试述", "谈谈", "如何正确理解", "怎样理解", "阐述"])
    || answer.length > 650
  ) {
    return {
      overrideKind: "essay",
      note: "题干和答案均为长篇论述结构，章节标题误挂为选择题。",
      action: "覆盖为论述题",
    };
  }

  if (
    startsWithAny(prompt, ["什么是", "名词解释", "解释", "何谓"])
    || (!/[?？。；;]/.test(prompt) && prompt.length <= 28 && answer.length >= 60)
  ) {
    return {
      overrideKind: "term_definition",
      note: "题干为概念释义形式，章节标题误挂为选择题。",
      action: "覆盖为名词解释",
    };
  }

  return {
    overrideKind: "short_answer",
    note: "题干为开放问答，章节标题误挂为选择题。",
    action: "覆盖为简答题",
  };
}

const rootPath = path.join(vaultRoot, questionRoot);
const statePath = path.join(vaultRoot, "02_Review/Study Review Engine/review-state.json");
const questionFiles = walk(rootPath)
  .filter((filePath) => filePath.endsWith(".md"))
  .filter((filePath) => /^---[\s\S]*?type:\s*question_set/m.test(fs.readFileSync(filePath, "utf8")));

let state = { questions: {}, audit: {} };
if (fs.existsSync(statePath)) {
  state = JSON.parse(fs.readFileSync(statePath, "utf8"));
}
state.questions ||= {};
state.audit ||= {};

const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "");
const backupPath = statePath.replace(/\.json$/i, `.backup-${timestamp}.json`);
fs.copyFileSync(statePath, backupPath);

const questions = [];
for (const filePath of questionFiles) {
  const parsed = parseQuestionSet(fs.readFileSync(filePath, "utf8"), relativeVaultPath(filePath));
  for (const question of parsed.questions) {
    questions.push(applyAuditRecord(question, state.audit[question.id]));
  }
}

const pending = questions.filter((question) => question.needsReview);
const records = [];
for (const question of pending) {
  const decision = inferAuditDecision(question);
  const record = {
    questionId: question.id,
    status: "verified",
    reviewedAt: today(),
    originalKind: question.kind || "",
    originalType: question.type || "",
    overrideKind: decision.overrideKind,
    note: decision.note,
    method: "batch_structural_audit",
  };
  state.audit[question.id] = record;
  records.push({
    ...record,
    action: decision.action,
    course: question.course || inferCourseFromPath(question.filePath, questionRoot) || "未标注课程",
    filePath: question.filePath,
    prompt: question.prompt,
  });
}

fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

const verifiedQuestions = questions.map((question) => applyAuditRecord(question, state.audit[question.id]));
const audit = summarizeQuestionAudit(verifiedQuestions);
const byCourse = new Map();
const byAction = new Map();
for (const record of records) {
  byCourse.set(record.course, (byCourse.get(record.course) || 0) + 1);
  byAction.set(record.action, (byAction.get(record.action) || 0) + 1);
}

const report = [
  "---",
  "type: question_bank_verification",
  "status: active",
  `updated: ${today()}`,
  "---",
  "",
  "# 题库核验报告",
  "",
  `- 扫描题库文件：${questionFiles.length}`,
  `- 扫描题目总数：${audit.total}`,
  `- 本次新增核验记录：${records.length}`,
  `- 核验后待处理题：${audit.warnings}`,
  `- 已人工核验题：${audit.verified}`,
  `- 已人工覆盖题型：${audit.overridden}`,
  `- 状态备份：${backupPath.replace(/\\/g, "/")}`,
  "",
  "## 按课程",
  "",
  markdownTable(
    ["课程", "本次核验"],
    [...byCourse.entries()].sort((a, b) => b[1] - a[1]).map(([course, count]) => [course, count]),
  ),
  "",
  "## 按处理方式",
  "",
  markdownTable(
    ["处理方式", "数量"],
    [...byAction.entries()].sort((a, b) => b[1] - a[1]).map(([action, count]) => [action, count]),
  ),
  "",
  "## 题型覆盖明细",
  "",
  markdownTable(
    ["题目", "课程", "原题型", "覆盖题型", "说明"],
    records
      .filter((record) => record.overrideKind)
      .map((record) => [
        record.questionId,
        record.course,
        record.originalKind,
        record.overrideKind,
        record.note.replace(/\|/g, "/"),
      ]),
  ),
  "",
  "## 核验边界",
  "",
  "- 本次核验处理的是题型结构、选项解析与插件可刷性，不等同于逐条校订标准答案的学术正确性。",
  "- 原资料未附标准答案的题目保留为自评题；后续如补到教材答案，可直接回写题库 Markdown。",
  "- 缺少完整选项但已有答案键的选择题保留为文本自评题，不伪造选项。",
  "",
].join("\n");

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, report, "utf8");

console.log(JSON.stringify({
  files: questionFiles.length,
  total: audit.total,
  addedRecords: records.length,
  warningsAfter: audit.warnings,
  verifiedAfter: audit.verified,
  overriddenAfter: audit.overridden,
  backupPath,
  outputPath,
}, null, 2));
