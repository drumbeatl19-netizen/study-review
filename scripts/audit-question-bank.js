const fs = require("node:fs");
const path = require("node:path");
const { applyAuditRecord, parseQuestionSet, summarizeQuestionAudit } = require("../src/core");

const vaultRoot = process.argv[2];
const questionRoot = process.argv[3] || "01_Courses";
const outputPath = process.argv[4];

if (!vaultRoot || !outputPath) {
  console.error("Usage: node scripts/audit-question-bank.js <vault-root> [question-root] <output-path>");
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

const rootPath = path.join(vaultRoot, questionRoot);
const questionFiles = walk(rootPath)
  .filter((filePath) => filePath.endsWith(".md"))
  .filter((filePath) => /^---[\s\S]*?type:\s*question_set/m.test(fs.readFileSync(filePath, "utf8")));

const questions = [];
const fileAudits = [];
const statePath = path.join(vaultRoot, "02_Review/Study Review Engine/review-state.json");
let reviewState = { audit: {} };
if (fs.existsSync(statePath)) {
  try {
    reviewState = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch (_error) {
    reviewState = { audit: {} };
  }
}

for (const filePath of questionFiles) {
  const markdown = fs.readFileSync(filePath, "utf8");
  const parsed = parseQuestionSet(markdown, relativeVaultPath(filePath));
  const parsedQuestions = parsed.questions.map((question) => applyAuditRecord(question, reviewState.audit?.[question.id]));
  questions.push(...parsedQuestions);
  const audit = summarizeQuestionAudit(parsedQuestions);
  fileAudits.push({
    filePath: relativeVaultPath(filePath),
    total: audit.total,
    corrected: audit.corrected,
    warnings: audit.warnings,
    missingOptions: audit.missingOptions,
  });
}

const courseGroups = new Map();
for (const question of questions) {
  const course = question.course || "未标注课程";
  if (!courseGroups.has(course)) courseGroups.set(course, []);
  courseGroups.get(course).push(question);
}

const audit = summarizeQuestionAudit(questions);
const lines = [
  "---",
  "type: question_bank_audit",
  "status: active",
  `updated: ${new Date().toISOString().slice(0, 10)}`,
  "---",
  "",
  "# 题库审计报告",
  "",
  `- 题库文件：${questionFiles.length}`,
  `- 已逐题扫描：${audit.total}`,
  `- 已可靠纠正题型：${audit.corrected}`,
  `- 待人工核验：${audit.warnings}`,
  `- 选择题缺少完整选项：${audit.missingOptions}`,
  `- 已人工核验：${audit.verified}`,
  `- 已人工覆盖题型：${audit.overridden}`,
  "",
  "## 按课程",
  "",
  markdownTable(
    ["课程", "总题数", "已纠正", "待核验", "缺少选项"],
    [...courseGroups.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([course, values]) => {
        const result = summarizeQuestionAudit(values);
        return [course, result.total, result.corrected, result.warnings, result.missingOptions];
      }),
  ),
  "",
  "## 规范化题型分布",
  "",
  markdownTable(
    ["题型", "数量"],
    Object.entries(audit.typeCounts).sort((a, b) => b[1] - a[1]).map(([type, count]) => [type, count]),
  ),
  "",
  "## 需要继续核验的来源文件",
  "",
  markdownTable(
    ["来源文件", "总题数", "已纠正", "待核验", "缺少选项"],
    fileAudits
      .filter((item) => item.warnings > 0 || item.corrected > 0)
      .sort((a, b) => b.warnings - a.warnings || b.corrected - a.corrected)
      .map((item) => [
        `[[${item.filePath}]]`,
        item.total,
        item.corrected,
        item.warnings,
        item.missingOptions,
      ]),
  ),
  "",
  "## 判定原则",
  "",
  "- 有完整选项且答案为单个选项字母：判定为单项选择题。",
  "- 有完整选项且答案包含多个选项字母：判定为多项选择题。",
  "- 章节题型与选项答案冲突时，仅在证据可靠时纠正。",
  "- 选择题缺少完整选项时保留警告，不伪装成可正常作答的选择题。",
  "- 非选择题出现 A/B 等例句但无选项答案时保留原题型，标记待人工核验。",
  "",
];

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, lines.join("\n"), "utf8");
console.log(JSON.stringify({
  files: questionFiles.length,
  total: audit.total,
  corrected: audit.corrected,
  warnings: audit.warnings,
  missingOptions: audit.missingOptions,
  outputPath,
}, null, 2));
