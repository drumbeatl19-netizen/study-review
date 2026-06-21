const {
  ItemView,
  MarkdownRenderer,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
} = require("obsidian");

const REVIEW_INTERVALS = {
  forgot: 1,
  hard: 2,
  basic: 4,
  good: 4,
  easy: 7,
};

const EASY_STREAK_INTERVALS = [7, 15, 30];

const REVIEW_STATUSES = new Set(["new", "forgot", "hard", "wrong", "due", "good", "easy"]);

const RATING_LABELS = {
  forgot: "忘记",
  hard: "困难",
  basic: "基本掌握",
  easy: "熟练",
};

const ERROR_TYPES = ["概念混淆", "记忆遗漏", "不会分析", "表达不完整", "粗心"];
const UNMARKED_COURSE = "未标注课程";

RATING_LABELS.forgot = "忘记";
RATING_LABELS.hard = "困难";
RATING_LABELS.basic = "基本掌握";
RATING_LABELS.good = "基本掌握";
RATING_LABELS.easy = "熟练";

const CHINESE_SLUG_MAP = new Map(
  Object.entries({
    语: "yu",
    言: "yan",
    学: "xue",
    概: "gai",
    论: "lun",
    题: "ti",
    库: "ku",
    音: "yin",
    导: "dao",
    与: "yu",
    系: "xi",
    统: "tong",
    汇: "hui",
    构: "gou",
    词: "ci",
    法: "fa",
    义: "yi",
    用: "yong",
    文: "wen",
    字: "zi",
    演: "yan",
    变: "bian",
    分: "fen",
    化: "hua",
    接: "jie",
    触: "chu",
  }),
);

function parseQuestionSet(markdown, filePath) {
  const frontmatter = parseFrontmatter(markdown);
  const content = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const lines = content.split(/\r?\n/);
  const questions = [];
  let currentType = "";

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const section = line.match(/^##\s+(.+?)\s*$/);
    if (section) {
      currentType = section[1].trim();
      continue;
    }

    const heading = line.match(/^###\s+(.+?)\s*$/);
    if (!heading) continue;

    const headingText = heading[1].trim();
    const bodyLines = [];
    let cursor = index + 1;
    while (cursor < lines.length && !/^#{2,3}\s+/.test(lines[cursor])) {
      bodyLines.push(lines[cursor]);
      cursor += 1;
    }

    const body = bodyLines.join("\n");
    const blockId = (body.match(/\^([A-Za-z0-9_-]+)/) || [])[1];
    const answer = extractAnswer(body);
    const questionArea = extractQuestionArea(body);
    const parsedContent = parseQuestionContent(questionArea, headingText);
    const classification = classifyQuestionType(currentType, parsedContent.options, answer, parsedContent.prompt);
    const concepts = extractWikiLinks(answer);
    const id = blockId || `${slugifyPath(filePath)}-${questions.length + 1}`;

    questions.push({
      id,
      blockId: blockId || "",
      hasBlockId: Boolean(blockId),
      heading: headingText,
      prompt: parsedContent.prompt,
      type: classification.label,
      rawType: currentType,
      kind: classification.kind,
      options: parsedContent.options,
      answerKeys: classification.answerKeys,
      typeCorrected: classification.corrected,
      needsReview: classification.needsReview,
      warnings: classification.warnings,
      answer,
      concepts,
      filePath,
      source: frontmatter.source || "",
      course: frontmatter.course || "",
      topic: frontmatter.topic || "",
      priority: frontmatter.priority || frontmatter.focus || "",
    });

    index = cursor - 1;
  }

  return {
    course: frontmatter.course || "",
    topic: frontmatter.topic || "",
    source: frontmatter.source || "",
    filePath,
    questions,
  };
}

function stripQuestionId(value) {
  return String(value || "").replace(/^[^｜|]{1,120}[｜|]\s*/, "").trim();
}

function extractQuestionArea(body) {
  const beforeAnswer = String(body || "").split(/^>\s*\[!answer\]/im)[0];
  const marker = beforeAnswer.match(/\*\*题目\*\*\s*[：:]?\s*/);
  if (marker) return beforeAnswer.slice(marker.index + marker[0].length).trim();
  return "";
}

function parseQuestionContent(questionArea, headingText = "") {
  const area = String(questionArea || "").trim();
  let optionMarkers = normalizeOptionMarkers(collectOptionMarkers(area, /([A-H])\s*[.．、:：]\s*/g));
  if (optionMarkers.length < 2) {
    optionMarkers = normalizeOptionMarkers(collectOptionMarkers(area, /([A-H])(?=[\u4e00-\u9fff“"《（(])/g));
  }
  const uniqueKeys = new Set(optionMarkers.map((marker) => marker.key));
  const options = optionMarkers.length >= 2 && uniqueKeys.size >= 2
    ? optionMarkers.map((marker, index) => ({
      key: marker.key,
      text: area.slice(marker.contentStart, optionMarkers[index + 1]?.start ?? area.length).trim(),
    })).filter((option) => option.text)
    : [];

  const promptSource = options.length > 0 ? area.slice(0, optionMarkers[0].start) : area;
  const prompt = promptSource
    .replace(/^\^[A-Za-z0-9_-]+\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim() || stripQuestionId(headingText);

  return { prompt, options };
}

function collectOptionMarkers(area, optionPattern) {
  const markers = [];
  let match;
  while ((match = optionPattern.exec(area)) !== null) {
    markers.push({
      key: match[1].toUpperCase(),
      start: match.index,
      contentStart: optionPattern.lastIndex,
    });
  }
  return markers;
}

function normalizeOptionMarkers(markers) {
  const firstAIndex = markers.findIndex((marker) => marker.key === "A");
  if (firstAIndex < 0) return [];

  const result = [];
  let expectedCode = "A".charCodeAt(0);
  for (const marker of markers.slice(firstAIndex)) {
    const code = marker.key.charCodeAt(0);
    if (code !== expectedCode) continue;
    result.push(marker);
    expectedCode += 1;
    if (expectedCode > "H".charCodeAt(0)) break;
  }
  return result.length >= 2 ? result : [];
}

function extractAnswerKeys(answer) {
  const lines = String(answer || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^关联知识点/.test(line));

  for (const line of lines.slice(0, 3)) {
    const normalized = line
      .replace(/^【\s*(?:参考)?答案\s*】\s*/i, "")
      .replace(/^(?:参考答案|答案)\s*[：:]\s*/i, "")
      .trim()
      .toUpperCase();
    const match = normalized.match(/^([A-H](?:[\s、,，/;；]*[A-H]){0,7})(?=$|[\s、,，/;；。．.）\])】]|关联知识点|【解析】|解析)/);
    if (match) return [...new Set(match[1].match(/[A-H]/g) || [])];
  }

  return [];
}

function rawQuestionKind(rawType) {
  const value = String(rawType || "").trim();
  if (/多项|多选/.test(value)) return "multiple_choice";
  if (/单项|单选/.test(value)) return "single_choice";
  if (/选择题/.test(value)) return "choice_unknown";
  if (/填空/.test(value)) return "fill_blank";
  if (/名词解释/.test(value)) return "term_definition";
  if (/论述/.test(value)) return "essay";
  if (/简答|知识题|课后习题|复习要点|候选问答|章节笔记/.test(value)) return "short_answer";
  return "short_answer";
}

function typeLabel(kind, rawType = "") {
  const labels = {
    single_choice: "单项选择题",
    multiple_choice: "多项选择题",
    choice_unknown: "选择题（待核验）",
    single_choice_missing: "单项选择题（选项缺失）",
    multiple_choice_missing: "多项选择题（选项缺失）",
    fill_blank: "填空题",
    term_definition: "名词解释",
    short_answer: "简答题",
    essay: "论述题",
  };
  return labels[kind] || String(rawType || "题目");
}

function questionKindLabel(kind, rawType = "") {
  return typeLabel(kind, rawType);
}

function classifyQuestionType(rawType, options = [], answer = "", prompt = "") {
  const rawKind = rawQuestionKind(rawType);
  const answerKeys = extractAnswerKeys(answer);
  const warnings = [];
  let needsReview = false;
  let kind = rawKind;

  if (options.length >= 2) {
    if (answerKeys.length > 1) kind = "multiple_choice";
    else if (answerKeys.length === 1) kind = "single_choice";
    else if (rawKind !== "single_choice" && rawKind !== "multiple_choice") {
      warnings.push("题干包含选项，但答案未提供选项字母；保留原题型，需人工核验。");
      needsReview = true;
    }
  } else if (rawKind === "single_choice" || rawKind === "multiple_choice" || rawKind === "choice_unknown") {
    kind = answerKeys.length > 1 ? "multiple_choice_missing" : "single_choice_missing";
    warnings.push("题目标注为选择题，但未解析到完整选项。");
    needsReview = true;
  } else if (/^\s*(论述|试论)/.test(prompt)) {
    kind = "essay";
  } else if (/^\s*(简述|简答)/.test(prompt)) {
    kind = "short_answer";
  }

  const comparableRaw = rawKind.replace(/_missing$/, "");
  const comparableKind = kind.replace(/_missing$/, "");
  const corrected = comparableKind !== comparableRaw;
  if (corrected) warnings.unshift(`已根据选项与答案将原题型“${rawType || "未标注"}”纠正为“${typeLabel(kind, rawType)}”。`);

  return {
    kind,
    label: typeLabel(kind, rawType),
    answerKeys,
    corrected,
    needsReview,
    warnings,
  };
}

function createAuditRecord(question, values = {}) {
  const now = values.reviewedAt || today();
  const overrideKind = String(values.overrideKind || "").trim();
  const note = String(values.note || "").trim();
  return {
    questionId: question.id,
    status: values.status || "verified",
    reviewedAt: now,
    originalKind: question.kind || "",
    originalType: question.type || "",
    overrideKind,
    note,
  };
}

function applyAuditRecord(question, record) {
  if (!record) return question;
  const next = {
    ...question,
    auditRecord: record,
    auditStatus: record.status || "",
    auditNote: record.note || "",
  };

  if (record.overrideKind) {
    next.kind = record.overrideKind;
    next.type = questionKindLabel(record.overrideKind, question.type);
    next.typeOverridden = true;
    next.needsReview = false;
    next.warnings = [
      `人工核验：题型已设为“${next.type}”。${record.note ? `备注：${record.note}` : ""}`,
    ];
    return next;
  }

  if (record.status === "verified") {
    next.needsReview = false;
    next.verified = true;
  }

  return next;
}

function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};

  return match[1].split(/\r?\n/).reduce((acc, line) => {
    const pair = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!pair) return acc;
    acc[pair[1]] = pair[2].replace(/^["']|["']$/g, "").trim();
    return acc;
  }, {});
}

function extractAnswer(body) {
  const lines = body.split(/\r?\n/);
  const answerLines = [];
  let collecting = false;

  for (const line of lines) {
    if (/^>\s*\[!answer\]/i.test(line)) {
      collecting = true;
      continue;
    }
    if (!collecting) continue;
    if (line.trim() === "") {
      answerLines.push("");
      continue;
    }
    if (!line.startsWith(">")) break;
    answerLines.push(line.replace(/^>\s?/, ""));
  }

  return answerLines.join("\n").trim();
}

function extractWikiLinks(text) {
  const links = [];
  for (const match of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const target = match[1].split("|")[0].replace(/#.*$/, "").trim();
    if (target) links.push(target);
  }
  return [...new Set(links)];
}

function normalizeConceptTitleFromPath(filePath) {
  const filename = normalizeVaultPath(filePath).split("/").pop() || "";
  return filename
    .replace(/\.md$/i, "")
    .replace(/^C\d+[_-]/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
}

function extractMarkdownTitle(markdown, filePath = "") {
  const heading = markdown.match(/^#\s+(.+?)\s*$/m);
  return (heading ? heading[1] : normalizeConceptTitleFromPath(filePath)).trim();
}

function conceptLinkTarget(concept) {
  return normalizeVaultPath(concept.path || concept.filePath || "").replace(/\.md$/i, "");
}

function uniqueNonEmpty(values) {
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
}

function matchConceptLinksForQuestion(question, conceptNotes = [], questionRoot = "", limit = 12) {
  const text = `${question.prompt || ""}\n${question.answer || ""}`;
  const questionCourse = getQuestionCourseKey(question, questionRoot);
  const links = [...(question.concepts || [])];

  for (const concept of conceptNotes) {
    const conceptCourse = String(concept.course || inferCourseFromPath(concept.path || concept.filePath, questionRoot) || "").trim();
    if (conceptCourse && questionCourse && questionCourse !== UNMARKED_COURSE && conceptCourse !== questionCourse) continue;

    const aliases = uniqueNonEmpty([
      concept.title,
      normalizeConceptTitleFromPath(concept.path || concept.filePath),
      ...(concept.aliases || []),
    ]);
    if (!aliases.some((alias) => alias.length >= 2 && text.includes(alias))) continue;

    const target = conceptLinkTarget(concept);
    if (target) links.push(target);
    if ([...new Set(links)].length >= limit) break;
  }

  return [...new Set(links)].slice(0, limit);
}

function isPriorityQuestion(question, state) {
  if (state?.focus) return true;
  return /^(true|yes|high|focus|urgent|重点)$/i.test(String(question.priority || "").trim());
}

function isChoiceKind(kind = "") {
  return /choice/.test(String(kind));
}

function getAnswerInputPolicy(mode, questionKind = "") {
  if (isChoiceKind(questionKind)) {
    if (mode === "exam") {
      return {
        required: false,
        emphasis: "strong",
        message: "模拟考试请先选择答案；提交前不显示参考答案。",
      };
    }
    if (mode === "focus") {
      return {
        required: false,
        emphasis: "strong",
        message: "重点题库请先选择答案，再查看解析。",
      };
    }
    if (mode === "review") {
      return {
        required: false,
        emphasis: "strong",
        message: "这是错题或到期复习，请先选择答案再看解析。",
      };
    }
    return {
      required: false,
      emphasis: "optional",
      message: "先选择答案，再点击提交并显示答案。",
    };
  }

  if (mode === "focus") {
    return {
      required: false,
      emphasis: "strong",
      message: "重点题库用于紧急复习，强烈建议输入完整答案后再看解析。",
    };
  }
  if (mode === "review") {
    return {
      required: false,
      emphasis: "strong",
      message: "这是错题或到期复习，建议输入完整答案后再看解析。",
    };
  }
  if (mode === "exam") {
    return {
      required: false,
      emphasis: "strong",
      message: "模拟考试建议输入完整答案；提交前不显示参考答案。",
    };
  }
  return {
    required: false,
    emphasis: "optional",
    message: "可先在心里作答；输入答案可帮助复盘。",
  };
}

function scheduleNextReview(rating, fromDate, stage = 0, easyStreak = 0) {
  const normalizedRating = rating === "good" ? "basic" : rating;
  const streak = typeof stage === "object"
    ? Number.parseInt(stage.easyStreak || 0, 10)
    : Number.parseInt(easyStreak || 0, 10);
  const days = normalizedRating === "easy"
    ? EASY_STREAK_INTERVALS[Math.min(Math.max(streak, 1), EASY_STREAK_INTERVALS.length) - 1]
    : REVIEW_INTERVALS[normalizedRating] || REVIEW_INTERVALS.basic;
  const date = parseDate(fromDate);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDate(date);
}

function updateQuestionState(previousState, attempt) {
  const prev = normalizeQuestionState(previousState || {});
  const rating = attempt.rating || "basic";
  const status = ratingToStatus(rating, attempt.errorTypes);
  const nextStage = nextStageForRating(prev.stage || 0, rating);
  const isMiss = status === "forgot" || status === "hard" || status === "wrong";
  const easyStreak = status === "easy" ? (prev.easyStreak || 0) + 1 : 0;
  const practiceCount = (prev.practiceCount || 0) + 1;
  const wrongCount = (prev.wrongCount || 0) + (isMiss ? 1 : 0);
  const nextReviewAt = scheduleNextReview(rating, attempt.answeredAt, nextStage, easyStreak);

  return {
    questionId: prev.questionId,
    course: prev.course || attempt.course || "",
    status,
    practiceCount,
    wrongCount,
    lastReviewedAt: attempt.answeredAt,
    nextReviewAt,
    starred: Boolean(prev.starred),
    needsCheck: Boolean(prev.needsCheck),
    focus: Boolean(prev.focus),
    stage: nextStage,
    due: nextReviewAt,
    attempts: practiceCount,
    correctStreak: isMiss ? 0 : (prev.correctStreak || 0) + 1,
    easyStreak,
    errorCount: wrongCount,
    lastRating: rating,
    lastRatingLabel: RATING_LABELS[rating] || rating,
    lastMode: attempt.mode || "practice",
    lastAnswer: attempt.userAnswer || "",
    lastReviewed: attempt.answeredAt,
    errorTypes: [...new Set(attempt.errorTypes || prev.errorTypes || [])],
  };
}

function nextStageForRating(stage, rating) {
  if (rating === "forgot") return Math.max(1, stage - 3);
  if (rating === "hard") return Math.max(1, stage - 1);
  if (rating === "easy") return Math.min(6, stage + 2);
  return Math.min(6, stage + 1);
}

function ratingToStatus(rating, errorTypes = []) {
  if (rating === "forgot") return "forgot";
  if (rating === "hard") return "hard";
  if (rating === "wrong" || (errorTypes || []).length > 0) return "wrong";
  if (rating === "easy") return "easy";
  return "good";
}

function normalizeReviewStatus(status, practiceCount = 0) {
  if (!practiceCount) return "new";
  const value = String(status || "").trim();
  if (value === "basic") return "good";
  if (REVIEW_STATUSES.has(value)) return value;
  return "good";
}

function normalizeQuestionState(previousState = {}, question = {}) {
  const previous = previousState || {};
  const practiceCount = Math.max(0, Number.parseInt(previous.practiceCount ?? previous.attempts ?? 0, 10) || 0);
  const wrongCount = Math.max(0, Number.parseInt(previous.wrongCount ?? previous.errorCount ?? 0, 10) || 0);
  const nextReviewAt = previous.nextReviewAt || previous.due || "";
  const lastReviewedAt = previous.lastReviewedAt || previous.lastReviewed || "";
  const starred = Boolean(previous.starred ?? previous.focus);
  const status = normalizeReviewStatus(previous.status || ratingToStatus(previous.lastRating || "basic", previous.errorTypes), practiceCount);

  return {
    ...previous,
    questionId: previous.questionId || question.id || "",
    course: previous.course || question.course || question.courseKey || "",
    status,
    practiceCount,
    wrongCount,
    lastReviewedAt,
    nextReviewAt,
    starred,
    needsCheck: Boolean(previous.needsCheck ?? question.needsReview),
    focus: starred,
    due: nextReviewAt,
    attempts: practiceCount,
    errorCount: wrongCount,
  };
}

function getReviewStatus(state, date = today()) {
  const normalized = normalizeQuestionState(state);
  if ((normalized.practiceCount || 0) === 0) return "new";
  if (isDue(normalized, date)) return "due";
  return normalizeReviewStatus(normalized.status, normalized.practiceCount);
}

function summarizeReviewProgress(questions, states = {}, date = today()) {
  const values = questions || [];
  const summary = {
    total: values.length,
    practiced: 0,
    mastered: 0,
    pending: 0,
    unstarted: 0,
    percent: 0,
  };

  for (const question of values) {
    const rawState = typeof states === "function"
      ? states(question.id, question)
      : (states.questions?.[question.id] || states[question.id]);
    const state = normalizeQuestionState(rawState, question);
    const status = getReviewStatus(state, date);
    if (status === "new") {
      summary.unstarted += 1;
      continue;
    }

    summary.practiced += 1;
    if (status === "good" || status === "easy") summary.mastered += 1;
    else if (status === "forgot" || status === "hard" || status === "wrong" || status === "due") summary.pending += 1;
  }

  summary.practiced = summary.total - summary.unstarted;
  summary.percent = summary.total > 0 ? Math.round((summary.practiced / summary.total) * 100) : 0;
  return summary;
}

function parseDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function today() {
  return formatDate(new Date());
}

function slugifyPath(filePath) {
  let result = "";
  for (const char of filePath.toLowerCase()) {
    if (/[a-z0-9]/.test(char)) {
      result += char;
    } else if (CHINESE_SLUG_MAP.has(char)) {
      result += `-${CHINESE_SLUG_MAP.get(char)}-`;
    } else {
      result += "-";
    }
  }
  return result.replace(/-+/g, "-").replace(/^-|-$/g, "");
}

function isDue(state, date = today()) {
  const nextReviewAt = state?.nextReviewAt || state?.due || "";
  return Boolean(nextReviewAt) && nextReviewAt <= date;
}

function normalizeVaultPath(value) {
  return String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

function inferCourseRoot(filePath, questionRoot = "") {
  const normalizedFile = normalizeVaultPath(filePath);
  const normalizedRoot = normalizeVaultPath(questionRoot);
  if (!normalizedFile || !normalizedRoot) return "";
  if (normalizedFile === normalizedRoot) return normalizedRoot;
  if (!normalizedFile.startsWith(`${normalizedRoot}/`)) return "";
  const rest = normalizedFile.slice(normalizedRoot.length + 1);
  const [courseFolder] = rest.split("/");
  return courseFolder ? `${normalizedRoot}/${courseFolder}` : "";
}

function inferCourseFromPath(filePath, questionRoot = "") {
  const root = inferCourseRoot(filePath, questionRoot);
  if (!root) return "";
  const parts = root.split("/");
  return parts[parts.length - 1] || "";
}

function getQuestionCourseKey(question, questionRoot = "") {
  return String(question.course || inferCourseFromPath(question.filePath, questionRoot) || UNMARKED_COURSE).trim();
}

function buildCourseOptions(questions, questionRoot = "") {
  const stats = new Map();
  for (const question of questions) {
    const value = getQuestionCourseKey(question, questionRoot);
    const previous = stats.get(value) || { value, label: value, count: 0 };
    previous.count += 1;
    stats.set(value, previous);
  }
  return [...stats.values()].sort((a, b) => a.label.localeCompare(b.label));
}

function filterQuestionsByCourse(questions, selectedCourse, questionRoot = "") {
  const course = String(selectedCourse || "").trim();
  if (!course) return questions;
  return questions.filter((question) => getQuestionCourseKey(question, questionRoot) === course);
}

function summarizeQuestionAudit(questions) {
  const values = questions || [];
  const typeCounts = {};
  for (const question of values) {
    const label = question.type || "未标注";
    typeCounts[label] = (typeCounts[label] || 0) + 1;
  }
  return {
    total: values.length,
    corrected: values.filter((question) => question.typeCorrected).length,
    warnings: values.filter((question) => question.needsReview).length,
    missingOptions: values.filter((question) => /_missing$/.test(question.kind || "")).length,
    verified: values.filter((question) => question.auditStatus === "verified").length,
    overridden: values.filter((question) => question.typeOverridden).length,
    typeCounts,
  };
}

function parseAliasList(value) {
  return String(value || "")
    .replace(/^\[|\]$/g, "")
    .split(/[,，、]/)
    .map((item) => item.replace(/^["']|["']$/g, "").trim())
    .filter(Boolean);
}


const VIEW_TYPE = "study-review-view";
const DEFAULT_STATE_FOLDER = ".obsidian/plugins/study-review";
const LEGACY_STATE_FOLDER = "02_Review/Study Review Engine";

const DEFAULT_SETTINGS = {
  interfaceLanguage: "zh-CN",
  questionRoot: "01_Courses",
  selectedCourse: "",
  stateFolder: DEFAULT_STATE_FOLDER,
  stateFile: `${DEFAULT_STATE_FOLDER}/review-state.json`,
  historyFile: `${DEFAULT_STATE_FOLDER}/session-history.json`,
  errorLogPath: "01_Courses/语言学概论/04_复习/错题本.md",
  dailyNewLimit: 10,
  defaultSessionSize: 10,
  showTotalProgress: true,
  enableEbbinghausReview: true,
  showQuestionTypeStats: false,
  showQuestionCheckDetails: false,
  showUsageGuide: false,
  autoScanOnStartup: true,
  autoValidateAfterScan: false,
};

const LEGACY_SETTINGS = {
  stateFolder: LEGACY_STATE_FOLDER,
  stateFile: `${LEGACY_STATE_FOLDER}/review-state.json`,
  historyFile: `${LEGACY_STATE_FOLDER}/session-history.json`,
};

const LANGUAGE_OPTIONS = [
  ["zh-CN", "简体中文"],
  ["zh-TW", "繁體中文"],
  ["en", "English"],
];

const UI_TEXT = {
  "zh-CN": {
    appName: "刷题",
    commandOpen: "打开刷题",
    commandScan: "扫描题库",
    scannedNotice: ({ questions, courses }) => `刷题：已扫描 ${questions} 道题，${courses} 门课程。`,
    validationNoticeFound: ({ warnings }) => `题库校验：${warnings} 道题需要人工确认。`,
    validationNoticeClean: "题库校验：未发现待确认题。",
    readFailedNotice: ({ path }) => `刷题：读取 ${path} 失败，已使用默认数据。`,
    openSettingsNotice: "请在 Obsidian 设置中打开“刷题”插件设置。",
    sessionFinishedNotice: "刷题：本次练习完成。",
    settingsTitle: "刷题设置",
    interfaceLanguage: "界面语言",
    interfaceLanguageDesc: "选择插件界面显示语言。",
    questionRoot: "题库目录",
    questionRootDesc: "扫描带有 type: question_set 的 Markdown 文件夹。",
    selectedCourse: "默认课程",
    selectedCourseDesc: "复习页面默认显示的课程；留空则混合全部已扫描题库。",
    allCourses: ({ count }) => `全部课程（${count}）`,
    errorLogPath: "错题本路径",
    errorLogPathDesc: "插件维护自动错题索引的 Markdown 文件。",
    defaultSessionSize: "默认题量",
    defaultSessionSizeDesc: "练习和模拟时默认抽取的题目数量。",
    showTotalProgress: "显示总进度",
    showTotalProgressDesc: "在首页显示已练习、掌握、待巩固、未开始和进度条。",
    enableEbbinghausReview: "启用艾宾浩斯复习",
    enableEbbinghausReviewDesc: "自评后按 1/2/4/7/15/30 天安排下次复习。",
    showQuestionTypeStats: "显示题型统计",
    showQuestionTypeStatsDesc: "在首页显示各题型数量明细。",
    showQuestionCheckDetails: "显示题库检查详情",
    showQuestionCheckDetailsDesc: "在首页显示待核验、已纠正和人工核验数量。",
    showUsageGuide: "显示使用说明",
    showUsageGuideDesc: "在首页显示简短使用说明。",
    autoScanOnStartup: "启动时自动扫描题库",
    autoScanOnStartupDesc: "插件加载后自动扫描题库。",
    autoValidateAfterScan: "扫描后自动校验题库",
    autoValidateAfterScanDesc: "扫描后提示题库校验结果。",
    course: "课程",
    allCoursesWithCount: ({ count }) => `全部课程（${count} 题）`,
    courseWithCount: ({ label, count }) => `${label}（${count} 题）`,
    currentCourse: ({ course }) => `当前：${course}`,
    currentAllCourses: "当前：全部课程",
    sessionSize: "题量",
    availableQuestions: ({ count }) => `可用 ${count} 题`,
    startReview: "开始复习",
    currentBank: "当前题库",
    dueToday: "今日到期",
    unpracticed: "未练",
    mistakes: "错题",
    totalProgress: "总进度",
    practicedProgress: ({ practiced, total }) => `已练习：${practiced} / ${total}`,
    mastered: ({ count }) => `掌握：${count}`,
    pending: ({ count }) => `待巩固：${count}`,
    unstarted: ({ count }) => `未开始：${count}`,
    singlePractice: "单独练习",
    newQuestions: "新题",
    focusQuestions: "重点题",
    mockExam: "模拟",
    bankManagement: "题库管理",
    scanBank: "扫描题库",
    validateBank: "校验题库",
    settings: "设置",
    questionTypeStats: "题型统计",
    bankCheck: "题库检查",
    correctedTypes: "题型已纠正",
    pendingVerification: "待核验",
    verifiedManually: "已人工核验",
    checkWarning: ({ warnings, missingOptions }) => `发现 ${warnings} 道题需要人工确认，其中 ${missingOptions} 道选择题缺少完整选项。`,
    enterBankValidation: "进入题库校验",
    usageGuide: "使用说明",
    usageGuidePriority: "开始复习会按今日到期、错题、重点题、未练新题补足题量。",
    usageGuideState: "自评后会更新练习次数、错误次数和下次复习日期。",
    usageGuideAudit: "校验题库只记录题型修正，不会自动改写原始 Markdown。",
  },
  "zh-TW": {
    appName: "刷題",
    commandOpen: "打開刷題",
    commandScan: "掃描題庫",
    scannedNotice: ({ questions, courses }) => `刷題：已掃描 ${questions} 道題，${courses} 門課程。`,
    validationNoticeFound: ({ warnings }) => `題庫校驗：${warnings} 道題需要人工確認。`,
    validationNoticeClean: "題庫校驗：未發現待確認題。",
    readFailedNotice: ({ path }) => `刷題：讀取 ${path} 失敗，已使用預設資料。`,
    openSettingsNotice: "請在 Obsidian 設定中打開「刷題」外掛設定。",
    sessionFinishedNotice: "刷題：本次練習完成。",
    settingsTitle: "刷題設定",
    interfaceLanguage: "介面語言",
    interfaceLanguageDesc: "選擇外掛介面顯示語言。",
    questionRoot: "題庫目錄",
    questionRootDesc: "掃描帶有 type: question_set 的 Markdown 資料夾。",
    selectedCourse: "預設課程",
    selectedCourseDesc: "複習頁面預設顯示的課程；留空則混合全部已掃描題庫。",
    allCourses: ({ count }) => `全部課程（${count}）`,
    errorLogPath: "錯題本路徑",
    errorLogPathDesc: "外掛維護自動錯題索引的 Markdown 檔案。",
    defaultSessionSize: "預設題量",
    defaultSessionSizeDesc: "練習和模擬時預設抽取的題目數量。",
    showTotalProgress: "顯示總進度",
    showTotalProgressDesc: "在首頁顯示已練習、掌握、待鞏固、未開始和進度條。",
    enableEbbinghausReview: "啟用艾賓浩斯複習",
    enableEbbinghausReviewDesc: "自評後按 1/2/4/7/15/30 天安排下次複習。",
    showQuestionTypeStats: "顯示題型統計",
    showQuestionTypeStatsDesc: "在首頁顯示各題型數量明細。",
    showQuestionCheckDetails: "顯示題庫檢查詳情",
    showQuestionCheckDetailsDesc: "在首頁顯示待核驗、已修正和人工核驗數量。",
    showUsageGuide: "顯示使用說明",
    showUsageGuideDesc: "在首頁顯示簡短使用說明。",
    autoScanOnStartup: "啟動時自動掃描題庫",
    autoScanOnStartupDesc: "外掛載入後自動掃描題庫。",
    autoValidateAfterScan: "掃描後自動校驗題庫",
    autoValidateAfterScanDesc: "掃描後提示題庫校驗結果。",
    course: "課程",
    allCoursesWithCount: ({ count }) => `全部課程（${count} 題）`,
    courseWithCount: ({ label, count }) => `${label}（${count} 題）`,
    currentCourse: ({ course }) => `目前：${course}`,
    currentAllCourses: "目前：全部課程",
    sessionSize: "題量",
    availableQuestions: ({ count }) => `可用 ${count} 題`,
    startReview: "開始複習",
    currentBank: "目前題庫",
    dueToday: "今日到期",
    unpracticed: "未練",
    mistakes: "錯題",
    totalProgress: "總進度",
    practicedProgress: ({ practiced, total }) => `已練習：${practiced} / ${total}`,
    mastered: ({ count }) => `掌握：${count}`,
    pending: ({ count }) => `待鞏固：${count}`,
    unstarted: ({ count }) => `未開始：${count}`,
    singlePractice: "單獨練習",
    newQuestions: "新題",
    focusQuestions: "重點題",
    mockExam: "模擬",
    bankManagement: "題庫管理",
    scanBank: "掃描題庫",
    validateBank: "校驗題庫",
    settings: "設定",
    questionTypeStats: "題型統計",
    bankCheck: "題庫檢查",
    correctedTypes: "題型已修正",
    pendingVerification: "待核驗",
    verifiedManually: "已人工核驗",
    checkWarning: ({ warnings, missingOptions }) => `發現 ${warnings} 道題需要人工確認，其中 ${missingOptions} 道選擇題缺少完整選項。`,
    enterBankValidation: "進入題庫校驗",
    usageGuide: "使用說明",
    usageGuidePriority: "開始複習會按今日到期、錯題、重點題、未練新題補足題量。",
    usageGuideState: "自評後會更新練習次數、錯誤次數和下次複習日期。",
    usageGuideAudit: "校驗題庫只記錄題型修正，不會自動改寫原始 Markdown。",
  },
  en: {
    appName: "Practice",
    commandOpen: "Open Practice",
    commandScan: "Scan Question Bank",
    scannedNotice: ({ questions, courses }) => `Practice: scanned ${questions} questions across ${courses} courses.`,
    validationNoticeFound: ({ warnings }) => `Question bank check: ${warnings} questions need review.`,
    validationNoticeClean: "Question bank check: no questions need review.",
    readFailedNotice: ({ path }) => `Practice: failed to read ${path}; using defaults.`,
    openSettingsNotice: "Open the Practice plugin settings in Obsidian settings.",
    sessionFinishedNotice: "Practice: session complete.",
    settingsTitle: "Practice Settings",
    interfaceLanguage: "Interface language",
    interfaceLanguageDesc: "Choose the display language for the plugin interface.",
    questionRoot: "Question root",
    questionRootDesc: "Folder scanned for Markdown files with type: question_set.",
    selectedCourse: "Selected course",
    selectedCourseDesc: "Default course shown in the review panel. Leave empty to mix all scanned question banks.",
    allCourses: ({ count }) => `All courses (${count})`,
    errorLogPath: "Error log path",
    errorLogPathDesc: "Markdown file where the plugin maintains its generated mistake index.",
    defaultSessionSize: "Default session size",
    defaultSessionSizeDesc: "Number of questions used for practice and mock exam sessions.",
    showTotalProgress: "Show total progress",
    showTotalProgressDesc: "Show practiced, mastered, pending, unstarted, and a progress bar on the home page.",
    enableEbbinghausReview: "Enable Ebbinghaus review",
    enableEbbinghausReviewDesc: "Schedule reviews after self-rating at 1/2/4/7/15/30 day intervals.",
    showQuestionTypeStats: "Show question type stats",
    showQuestionTypeStatsDesc: "Show counts for each question type on the home page.",
    showQuestionCheckDetails: "Show question bank check details",
    showQuestionCheckDetailsDesc: "Show pending review, corrected, and manually verified counts on the home page.",
    showUsageGuide: "Show usage guide",
    showUsageGuideDesc: "Show a short usage guide on the home page.",
    autoScanOnStartup: "Auto-scan on startup",
    autoScanOnStartupDesc: "Automatically scan the question bank after the plugin loads.",
    autoValidateAfterScan: "Auto-check after scan",
    autoValidateAfterScanDesc: "Show question bank check results after scanning.",
    course: "Course",
    allCoursesWithCount: ({ count }) => `All courses (${count} questions)`,
    courseWithCount: ({ label, count }) => `${label} (${count} questions)`,
    currentCourse: ({ course }) => `Current: ${course}`,
    currentAllCourses: "Current: all courses",
    sessionSize: "Size",
    availableQuestions: ({ count }) => `${count} available`,
    startReview: "Start review",
    currentBank: "Current bank",
    dueToday: "Due today",
    unpracticed: "Unpracticed",
    mistakes: "Mistakes",
    totalProgress: "Total progress",
    practicedProgress: ({ practiced, total }) => `Practiced: ${practiced} / ${total}`,
    mastered: ({ count }) => `Mastered: ${count}`,
    pending: ({ count }) => `Pending: ${count}`,
    unstarted: ({ count }) => `Unstarted: ${count}`,
    singlePractice: "Separate practice",
    newQuestions: "New",
    focusQuestions: "Focus",
    mockExam: "Mock",
    bankManagement: "Question bank",
    scanBank: "Scan bank",
    validateBank: "Check bank",
    settings: "Settings",
    questionTypeStats: "Question type stats",
    bankCheck: "Question bank check",
    correctedTypes: "Corrected types",
    pendingVerification: "Pending review",
    verifiedManually: "Manually verified",
    checkWarning: ({ warnings, missingOptions }) => `${warnings} questions need manual review, including ${missingOptions} choice questions with incomplete options.`,
    enterBankValidation: "Open bank check",
    usageGuide: "Usage guide",
    usageGuidePriority: "Start review fills the session by due questions, mistakes, focus questions, then new questions.",
    usageGuideState: "Self-rating updates practice count, mistake count, and next review date.",
    usageGuideAudit: "Question bank checks only record type corrections; they do not rewrite source Markdown.",
  },
};

function normalizeSettings(settings) {
  const next = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  if (!LANGUAGE_OPTIONS.some(([value]) => value === next.interfaceLanguage)) next.interfaceLanguage = DEFAULT_SETTINGS.interfaceLanguage;
  if (!next.stateFolder || next.stateFolder === LEGACY_SETTINGS.stateFolder) next.stateFolder = DEFAULT_SETTINGS.stateFolder;
  if (!next.stateFile || next.stateFile === LEGACY_SETTINGS.stateFile) next.stateFile = DEFAULT_SETTINGS.stateFile;
  if (!next.historyFile || next.historyFile === LEGACY_SETTINGS.historyFile) next.historyFile = DEFAULT_SETTINGS.historyFile;
  for (const key of [
    "showTotalProgress",
    "enableEbbinghausReview",
    "showQuestionTypeStats",
    "showQuestionCheckDetails",
    "showUsageGuide",
    "autoScanOnStartup",
    "autoValidateAfterScan",
  ]) {
    if (typeof next[key] !== "boolean") next[key] = DEFAULT_SETTINGS[key];
  }
  return next;
}

function translate(language, key, values = {}) {
  const table = UI_TEXT[language] || UI_TEXT[DEFAULT_SETTINGS.interfaceLanguage];
  const value = table[key] ?? UI_TEXT[DEFAULT_SETTINGS.interfaceLanguage][key] ?? key;
  return typeof value === "function" ? value(values) : value;
}

function normalizeStateContainer(value) {
  const state = value && typeof value === "object" ? value : {};
  state.questions = state.questions && typeof state.questions === "object" ? state.questions : {};
  state.audit = state.audit && typeof state.audit === "object" ? state.audit : {};
  return state;
}

function normalizeHistoryContainer(value) {
  const history = value && typeof value === "object" ? value : {};
  history.sessions = Array.isArray(history.sessions) ? history.sessions : [];
  return history;
}

function usesAdapterPath(path) {
  return normalizeVaultPath(path).startsWith(".obsidian/");
}

class StudyReviewEnginePlugin extends Plugin {
  t(key, values = {}) {
    return translate(this.settings?.interfaceLanguage, key, values);
  }

  async onload() {
    this.settings = normalizeSettings(Object.assign({}, DEFAULT_SETTINGS, await this.loadData()));
    this.state = await this.loadReviewState();
    this.history = await this.loadReviewHistory();
    this.questions = [];
    this.courseOptions = [];
    this.conceptNotes = [];

    this.registerView(VIEW_TYPE, (leaf) => new StudyReviewView(leaf, this));
    this.addRibbonIcon("book-open", this.t("appName"), () => this.activateView());
    this.addCommand({
      id: "open-study-review",
      name: this.t("commandOpen"),
      callback: () => this.activateView(),
    });
    this.addCommand({
      id: "scan-study-question-bank",
      name: this.t("commandScan"),
      callback: async () => {
        await this.scanQuestionBank();
        new Notice(this.t("scannedNotice", { questions: this.questions.length, courses: this.courseOptions.length }));
      },
    });
    this.addSettingTab(new StudyReviewSettingTab(this.app, this));

    await this.ensureDataFiles();
    await this.saveJson(this.settings.stateFile, this.state);
    await this.saveJson(this.settings.historyFile, this.history);
    await this.saveSettings();
    if (this.settings.autoScanOnStartup) {
      await this.scanQuestionBank();
    }
    if (this.settings.autoScanOnStartup && this.app.workspace?.onLayoutReady) {
      this.app.workspace.onLayoutReady(async () => {
        await this.scanQuestionBank();
      });
    }
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async activateView() {
    const leaf = this.app.workspace.getRightLeaf(false) || this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    this.app.workspace.revealLeaf(leaf);
  }

  async loadReviewState() {
    const current = await this.loadJson(this.settings.stateFile, null);
    if (current) return normalizeStateContainer(current);
    const legacy = await this.loadJson(LEGACY_SETTINGS.stateFile, null);
    return normalizeStateContainer(legacy || { questions: {}, audit: {} });
  }

  async loadReviewHistory() {
    const current = await this.loadJson(this.settings.historyFile, null);
    if (current) return normalizeHistoryContainer(current);
    const legacy = await this.loadJson(LEGACY_SETTINGS.historyFile, null);
    return normalizeHistoryContainer(legacy || { sessions: [] });
  }

  async scanQuestionBank() {
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((file) => file.path.startsWith(this.settings.questionRoot + "/"));

    this.conceptNotes = await this.scanConceptNotes(files);

    const parsed = [];
    for (const file of files) {
      const content = await this.app.vault.cachedRead(file);
      if (!/^---[\s\S]*?type:\s*question_set/m.test(content)) continue;
      const set = parseQuestionSet(content, file.path);
      const courseRoot = inferCourseRoot(file.path, this.settings.questionRoot);
      const inferredCourse = inferCourseFromPath(file.path, this.settings.questionRoot);
      for (const question of set.questions) {
        question.course = question.course || inferredCourse;
        question.courseRoot = courseRoot;
        question.courseKey = getQuestionCourseKey(question, this.settings.questionRoot);
        question.concepts = matchConceptLinksForQuestion(question, this.conceptNotes, this.settings.questionRoot);
        parsed.push(applyAuditRecord(question, this.getQuestionAuditRecord(question.id)));
      }
    }

    this.questions = parsed.sort((a, b) => a.filePath.localeCompare(b.filePath) || a.prompt.localeCompare(b.prompt));
    this.courseOptions = buildCourseOptions(this.questions, this.settings.questionRoot);
    if (this.ensureStatesForQuestions(this.questions)) {
      await this.saveJson(this.settings.stateFile, this.state);
    }
    if (this.settings.selectedCourse && !this.courseOptions.some((course) => course.value === this.settings.selectedCourse)) {
      this.settings.selectedCourse = "";
      await this.saveSettings();
    }
    if (this.settings.autoValidateAfterScan) {
      const audit = this.getQuestionAudit();
      new Notice(audit.warnings > 0
        ? this.t("validationNoticeFound", { warnings: audit.warnings })
        : this.t("validationNoticeClean"));
    }
    return this.questions;
  }

  async scanConceptNotes(files) {
    const notes = [];
    for (const file of files) {
      const content = await this.app.vault.cachedRead(file);
      const frontmatter = parseFrontmatter(content);
      const normalizedPath = normalizeVaultPath(file.path);
      const isConcept = /^concept$/i.test(frontmatter.type || "") || normalizedPath.includes("/02_概念/");
      if (!isConcept) continue;

      const title = extractMarkdownTitle(content, file.path);
      const aliases = uniqueNonEmpty([
        title,
        normalizeConceptTitleFromPath(file.path),
        ...parseAliasList(frontmatter.aliases),
      ]);
      notes.push({
        title,
        aliases,
        path: file.path,
        course: frontmatter.course || inferCourseFromPath(file.path, this.settings.questionRoot),
      });
    }

    return notes.sort((a, b) => b.title.length - a.title.length);
  }

  getCourseOptions() {
    return this.courseOptions || buildCourseOptions(this.questions, this.settings.questionRoot);
  }

  getActiveQuestions() {
    return filterQuestionsByCourse(this.questions, this.settings.selectedCourse, this.settings.questionRoot);
  }

  getQuestionAudit() {
    return summarizeQuestionAudit(this.getActiveQuestions());
  }

  getQuestionAuditRecord(questionId) {
    return this.state.audit?.[questionId] || null;
  }

  getVerificationQuestions(course = this.settings.selectedCourse) {
    return filterQuestionsByCourse(this.questions, course, this.settings.questionRoot).filter((question) => question.needsReview);
  }

  ensureStatesForQuestions(questions = this.questions) {
    this.state.questions = this.state.questions || {};
    let changed = false;
    for (const question of questions) {
      const previous = this.state.questions[question.id];
      const normalized = normalizeQuestionState(previous, {
        ...question,
        course: getQuestionCourseKey(question, this.settings.questionRoot),
      });
      normalized.questionId = question.id;
      normalized.course = getQuestionCourseKey(question, this.settings.questionRoot);
      normalized.starred = Boolean(normalized.starred || normalized.focus);
      normalized.focus = normalized.starred;
      normalized.needsCheck = Boolean(question.needsReview);
      const next = { ...(previous || {}), ...normalized };
      if (JSON.stringify(previous || {}) !== JSON.stringify(next)) {
        this.state.questions[question.id] = next;
        changed = true;
      }
    }
    return changed;
  }

  async saveQuestionAuditRecord(question, values = {}) {
    this.state.audit = this.state.audit || {};
    const record = createAuditRecord(question, values);
    this.state.audit[question.id] = record;
    this.questions = this.questions.map((item) => (item.id === question.id ? applyAuditRecord(item, record) : item));
    await this.saveJson(this.settings.stateFile, this.state);
    return record;
  }

  async setSelectedCourse(course) {
    this.settings.selectedCourse = String(course || "").trim();
    await this.saveSettings();
  }

  getQuestionState(questionId) {
    return normalizeQuestionState(this.state.questions[questionId] || { questionId, status: "new" });
  }

  async setQuestionFocus(questionId, focus) {
    const previous = this.getQuestionState(questionId);
    this.state.questions[questionId] = {
      ...previous,
      questionId,
      focus: Boolean(focus),
      starred: Boolean(focus),
    };
    await this.saveJson(this.settings.stateFile, this.state);
  }

  async recordAttempt(question, attempt) {
    const previous = this.getQuestionState(question.id);
    const next = updateQuestionState(previous, {
      ...attempt,
      course: getQuestionCourseKey(question, this.settings.questionRoot),
    });
    if (!this.settings.enableEbbinghausReview) {
      next.nextReviewAt = previous.nextReviewAt || "";
      next.due = next.nextReviewAt;
    }
    next.questionId = question.id;
    next.prompt = question.prompt;
    next.filePath = question.filePath;
    next.type = question.type;
    next.course = getQuestionCourseKey(question, this.settings.questionRoot);
    next.topic = question.topic;
    next.concepts = question.concepts || [];
    next.needsCheck = Boolean(question.needsReview);

    this.state.questions[question.id] = next;
    this.history.sessions.push({
      questionId: question.id,
      prompt: question.prompt,
      mode: attempt.mode,
      rating: attempt.rating,
      answeredAt: attempt.answeredAt,
      course: next.course,
      topic: next.topic,
      userAnswer: attempt.userAnswer || "",
      errorTypes: attempt.errorTypes || [],
    });

    await this.saveJson(this.settings.stateFile, this.state);
    await this.saveJson(this.settings.historyFile, this.history);

    if (attempt.rating === "forgot" || attempt.rating === "hard" || (attempt.errorTypes || []).length > 0) {
      await this.updateErrorLog(getQuestionCourseKey(question, this.settings.questionRoot));
    }
  }

  getDueQuestions(date = today(), course = this.settings.selectedCourse) {
    if (!this.settings.enableEbbinghausReview) return [];
    return filterQuestionsByCourse(this.questions, course, this.settings.questionRoot).filter((question) => {
      const state = this.getQuestionState(question.id);
      return (state.practiceCount || 0) > 0 && isDue(state, date);
    });
  }

  getMistakeQuestions(course = this.settings.selectedCourse) {
    return filterQuestionsByCourse(this.questions, course, this.settings.questionRoot).filter(
      (question) => (this.getQuestionState(question.id).wrongCount || 0) > 0,
    );
  }

  getFocusQuestions(course = this.settings.selectedCourse) {
    return filterQuestionsByCourse(this.questions, course, this.settings.questionRoot).filter((question) =>
      isPriorityQuestion(question, this.getQuestionState(question.id)),
    );
  }

  getNewQuestions(limit = this.settings.dailyNewLimit, course = this.settings.selectedCourse) {
    return filterQuestionsByCourse(this.questions, course, this.settings.questionRoot)
      .filter((question) => (this.getQuestionState(question.id).practiceCount || 0) === 0)
      .slice(0, limit);
  }

  getReviewQueue(limit = this.settings.defaultSessionSize, course = this.settings.selectedCourse) {
    return uniqueQuestions([
      ...this.getDueQuestions(today(), course),
      ...this.getMistakeQuestions(course),
      ...this.getFocusQuestions(course),
      ...this.getNewQuestions(Number.MAX_SAFE_INTEGER, course),
    ]).slice(0, limit);
  }

  getProgressSummary(course = this.settings.selectedCourse) {
    const questions = filterQuestionsByCourse(this.questions, course, this.settings.questionRoot);
    return summarizeReviewProgress(questions, (questionId) => this.getQuestionState(questionId), today());
  }

  getErrorLogPathForCourse(course) {
    const selected = String(course || "").trim();
    const question = this.questions.find((item) => getQuestionCourseKey(item, this.settings.questionRoot) === selected && item.courseRoot);
    if (question?.courseRoot) return `${question.courseRoot}/04_复习/错题本.md`;
    return this.settings.errorLogPath;
  }

  async updateErrorLog(course = this.settings.selectedCourse) {
    const mistakes = this.getMistakeQuestions(course)
      .map((question) => ({ question, state: this.getQuestionState(question.id) }))
      .sort((a, b) => (b.state.wrongCount || b.state.errorCount || 0) - (a.state.wrongCount || a.state.errorCount || 0));
    const errorLogPath = this.getErrorLogPathForCourse(course);

    const generated = [
      "<!-- STUDY_REVIEW_ENGINE_BEGIN -->",
      "",
      "## 自动错题索引",
      "",
      mistakes.length === 0 ? "暂无自动记录的错题。" : "",
      ...mistakes.flatMap(({ question, state }) => [
        `### ${question.prompt}`,
        "",
        `- 题目：${questionLink(question)}`,
        `- 课程：${question.course || "未标注"}`,
        `- 专题：${question.topic || "未标注"}`,
        `- 题型：${question.type || "未标注"}`,
        `- 错误次数：${state.wrongCount || state.errorCount || 0}`,
        `- 最近自评：${state.lastRatingLabel || state.lastRating || "未记录"}`,
        `- 最近错误类型：${(state.errorTypes || []).join("、") || "未标注"}`,
        `- 下次复习：${state.nextReviewAt || state.due || "未安排"}`,
        `- 对应概念：${(question.concepts || []).map((concept) => `[[${concept}]]`).join("、") || "未链接"}`,
        "",
      ]),
      "<!-- STUDY_REVIEW_ENGINE_END -->",
      "",
    ].join("\n");

    await this.ensureFolderForFile(errorLogPath);
    const existingFile = this.app.vault.getAbstractFileByPath(errorLogPath);
    if (!(existingFile instanceof TFile)) {
      await this.app.vault.create(errorLogPath, [
        "---",
        "type: error_log",
        "status: active",
        "---",
        "",
        "# 错题本",
        "",
        generated,
      ].join("\n"));
      return;
    }

    const current = await this.app.vault.cachedRead(existingFile);
    const next = replaceGeneratedBlock(current, generated, "STUDY_REVIEW_ENGINE");
    await this.app.vault.modify(existingFile, next);
  }

  async ensureDataFiles() {
    await this.ensureFolder(this.settings.stateFolder);
    await this.ensureJsonFile(this.settings.stateFile, { questions: {} });
    await this.ensureJsonFile(this.settings.historyFile, { sessions: [] });
  }

  async ensureJsonFile(path, value) {
    if (usesAdapterPath(path)) {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(path))) {
        await this.ensureFolderForFile(path);
        await adapter.write(path, JSON.stringify(value, null, 2));
      }
      return;
    }

    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      await this.ensureFolderForFile(path);
      await this.app.vault.create(path, JSON.stringify(value, null, 2));
    }
  }

  async loadJson(path, fallback) {
    if (usesAdapterPath(path)) {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(path))) return fallback;
      try {
        return JSON.parse(await adapter.read(path));
      } catch (error) {
        new Notice(this.t("readFailedNotice", { path }));
        return fallback;
      }
    }

    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return fallback;
    try {
      return JSON.parse(await this.app.vault.cachedRead(file));
    } catch (error) {
      new Notice(this.t("readFailedNotice", { path }));
      return fallback;
    }
  }

  async saveJson(path, value) {
    await this.ensureFolderForFile(path);
    const content = JSON.stringify(value, null, 2);
    if (usesAdapterPath(path)) {
      await this.app.vault.adapter.write(path, content);
      return;
    }

    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.vault.modify(file, content);
    } else {
      await this.app.vault.create(path, content);
    }
  }

  async ensureFolderForFile(filePath) {
    const parts = filePath.split("/");
    parts.pop();
    if (parts.length > 0) await this.ensureFolder(parts.join("/"));
  }

  async ensureFolder(path) {
    const parts = path.split("/").filter(Boolean);
    let current = "";
    if (usesAdapterPath(path)) {
      const adapter = this.app.vault.adapter;
      for (const part of parts) {
        current = current ? `${current}/${part}` : part;
        if (await adapter.exists(current)) continue;
        try {
          await adapter.mkdir(current);
        } catch (error) {
          const message = String(error?.message || error || "");
          if (!/exist|exists|EEXIST|already/i.test(message) && !(await adapter.exists(current))) throw error;
        }
      }
      return;
    }

    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

class StudyReviewView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.mode = "practice";
    this.session = [];
    this.currentIndex = 0;
    this.answerVisible = false;
    this.correctionOpen = false;
    this.questionMapOpen = false;
    this.sessionDrafts = new Map();
    this.userAnswer = "";
    this.selectedErrorTypes = new Set();
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return this.plugin.t("appName");
  }

  getIcon() {
    return "book-open";
  }

  async onOpen() {
    if (!this.plugin.questions.length) await this.plugin.scanQuestionBank();
    await this.renderDashboard();
  }

  async renderDashboard() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("study-review");
    this.renderSimpleDashboard(container);
  }

  renderSimpleDashboard(container) {
    const title = container.createEl("h1", { text: this.plugin.t("appName") });
    title.setAttr("aria-label", this.plugin.t("appName"));

    const activeQuestions = this.plugin.getActiveQuestions();
    const audit = this.plugin.getQuestionAudit();

    const courseBar = container.createDiv({ cls: "study-review-course-bar" });
    courseBar.createEl("label", { text: this.plugin.t("course") });
    const courseSelect = courseBar.createEl("select", { cls: "study-review-course-select" });
    const allOption = courseSelect.createEl("option", { text: this.plugin.t("allCoursesWithCount", { count: this.plugin.questions.length }) });
    allOption.value = "";
    for (const course of this.plugin.getCourseOptions()) {
      const option = courseSelect.createEl("option", { text: this.plugin.t("courseWithCount", { label: course.label, count: course.count }) });
      option.value = course.value;
    }
    courseSelect.value = this.plugin.settings.selectedCourse || "";
    courseSelect.addEventListener("change", async () => {
      await this.plugin.setSelectedCourse(courseSelect.value);
      await this.renderDashboard();
    });
    courseBar.createSpan({
      text: this.plugin.settings.selectedCourse
        ? this.plugin.t("currentCourse", { course: this.plugin.settings.selectedCourse })
        : this.plugin.t("currentAllCourses"),
      cls: "study-review-policy",
    });

    const sizeBar = container.createDiv({ cls: "study-review-session-size-bar" });
    sizeBar.createEl("label", { text: this.plugin.t("sessionSize") });
    const sizeInput = sizeBar.createEl("input", {
      type: "number",
      value: String(this.plugin.settings.defaultSessionSize || DEFAULT_SETTINGS.defaultSessionSize),
      cls: "study-review-size-input",
    });
    sizeInput.min = "1";
    sizeInput.max = String(Math.max(activeQuestions.length, 1));
    sizeInput.step = "1";
    sizeInput.addEventListener("change", async () => {
      await this.setSessionSize(sizeInput.value, activeQuestions.length);
      sizeInput.value = String(this.plugin.settings.defaultSessionSize);
    });
    sizeBar.createSpan({ text: this.plugin.t("availableQuestions", { count: activeQuestions.length }), cls: "study-review-policy" });

    const mainActions = container.createDiv({ cls: "study-review-toolbar study-review-main-actions" });
    mainActions.createEl("button", { text: this.plugin.t("startReview"), cls: "study-review-primary-button" }).addEventListener("click", () => this.startDueSession());

    const stats = container.createDiv({ cls: "study-review-stat-grid" });
    this.stat(stats, this.plugin.t("currentBank"), activeQuestions.length);
    this.stat(stats, this.plugin.t("dueToday"), this.plugin.getDueQuestions().length);
    this.stat(stats, this.plugin.t("unpracticed"), this.plugin.getNewQuestions(9999).length);
    this.stat(stats, this.plugin.t("mistakes"), this.plugin.getMistakeQuestions().length);

    if (this.plugin.settings.showTotalProgress) {
      this.renderProgressSummary(container, this.plugin.getProgressSummary());
    }

    const practice = container.createDiv({ cls: "study-review-section" });
    practice.createEl("h2", { text: this.plugin.t("singlePractice") });
    const practiceActions = practice.createDiv({ cls: "study-review-toolbar" });
    practiceActions.createEl("button", { text: this.plugin.t("newQuestions") }).addEventListener("click", () => this.startPracticeSession());
    practiceActions.createEl("button", { text: this.plugin.t("mistakes") }).addEventListener("click", () => this.startMistakeSession());
    practiceActions.createEl("button", { text: this.plugin.t("focusQuestions") }).addEventListener("click", () => this.startFocusSession());
    practiceActions.createEl("button", { text: this.plugin.t("mockExam") }).addEventListener("click", () => this.startExamSession());

    const management = container.createDiv({ cls: "study-review-section" });
    management.createEl("h2", { text: this.plugin.t("bankManagement") });
    const managementActions = management.createDiv({ cls: "study-review-toolbar" });
    managementActions.createEl("button", { text: this.plugin.t("scanBank") }).addEventListener("click", async () => {
      await this.plugin.scanQuestionBank();
      await this.renderDashboard();
    });
    managementActions.createEl("button", { text: this.plugin.t("validateBank") }).addEventListener("click", () => this.renderVerificationQueue());
    managementActions.createEl("button", { text: this.plugin.t("settings") }).addEventListener("click", () => this.openSettings());

    if (this.plugin.settings.showQuestionTypeStats) {
      const typePanel = container.createDiv({ cls: "study-review-panel" });
      typePanel.createEl("h2", { text: this.plugin.t("questionTypeStats") });
      const typeList = typePanel.createEl("ul", { cls: "study-review-list study-review-type-list" });
      for (const [type, count] of Object.entries(audit.typeCounts).sort((a, b) => b[1] - a[1])) {
        typeList.createEl("li", { text: `${type}：${count}` });
      }
    }

    if (this.plugin.settings.showQuestionCheckDetails) {
      const checkPanel = container.createDiv({ cls: "study-review-panel" });
      checkPanel.createEl("h2", { text: this.plugin.t("bankCheck") });
      const checkStats = checkPanel.createDiv({ cls: "study-review-stat-grid" });
      this.stat(checkStats, this.plugin.t("correctedTypes"), audit.corrected);
      this.stat(checkStats, this.plugin.t("pendingVerification"), audit.warnings);
      this.stat(checkStats, this.plugin.t("verifiedManually"), audit.verified);
      if (audit.warnings > 0) {
        checkPanel.createEl("p", {
          text: this.plugin.t("checkWarning", { warnings: audit.warnings, missingOptions: audit.missingOptions }),
          cls: "study-review-warning",
        });
        checkPanel.createEl("button", { text: this.plugin.t("enterBankValidation") }).addEventListener("click", () => this.renderVerificationQueue());
      }
    }

    if (this.plugin.settings.showUsageGuide) {
      const guide = container.createDiv({ cls: "study-review-panel" });
      guide.createEl("h2", { text: this.plugin.t("usageGuide") });
      const list = guide.createEl("ul", { cls: "study-review-list" });
      list.createEl("li", { text: this.plugin.t("usageGuidePriority") });
      list.createEl("li", { text: this.plugin.t("usageGuideState") });
      list.createEl("li", { text: this.plugin.t("usageGuideAudit") });
    }
  }

  renderProgressSummary(container, summary) {
    const panel = container.createDiv({ cls: "study-review-panel study-review-progress-panel" });
    panel.createEl("h2", { text: this.plugin.t("totalProgress") });
    const list = panel.createEl("ul", { cls: "study-review-list" });
    list.createEl("li", { text: this.plugin.t("practicedProgress", { practiced: summary.practiced, total: summary.total }) });
    list.createEl("li", { text: this.plugin.t("mastered", { count: summary.mastered }) });
    list.createEl("li", { text: this.plugin.t("pending", { count: summary.pending }) });
    list.createEl("li", { text: this.plugin.t("unstarted", { count: summary.unstarted }) });

    const progressRow = panel.createDiv({ cls: "study-review-progress-row" });
    const progress = progressRow.createEl("progress", { cls: "study-review-progress-meter" });
    progress.max = Math.max(summary.total, 1);
    progress.value = summary.practiced;
    progressRow.createSpan({ text: `${summary.percent}%` });
  }

  openSettings() {
    const settings = this.plugin.app.setting;
    if (settings?.open) settings.open();
    if (settings?.openTabById) {
      settings.openTabById(this.plugin.manifest?.id || "study-review");
      return;
    }
    new Notice(this.plugin.t("openSettingsNotice"));
  }

  stat(parent, label, value) {
    const stat = parent.createDiv({ cls: "study-review-stat" });
    stat.createEl("strong", { text: String(value) });
    stat.createSpan({ text: label });
  }

  getSessionSize(max = this.plugin.getActiveQuestions().length) {
    const parsed = Number.parseInt(this.plugin.settings.defaultSessionSize, 10);
    const fallback = DEFAULT_SETTINGS.defaultSessionSize;
    const value = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    const upper = Math.max(Number.parseInt(max, 10) || value, 1);
    return Math.max(1, Math.min(value, upper));
  }

  async setSessionSize(value, max = this.plugin.getActiveQuestions().length) {
    const parsed = Number.parseInt(value, 10);
    const upper = Math.max(Number.parseInt(max, 10) || DEFAULT_SETTINGS.defaultSessionSize, 1);
    this.plugin.settings.defaultSessionSize = Number.isFinite(parsed) && parsed > 0
      ? Math.max(1, Math.min(parsed, upper))
      : DEFAULT_SETTINGS.defaultSessionSize;
    await this.plugin.saveSettings();
  }

  renderVerificationQueue() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("study-review");

    const questions = this.plugin.getVerificationQuestions();
    const courseLabel = this.plugin.settings.selectedCourse || "全部课程";
    const top = container.createDiv({ cls: "study-review-meta-row" });
    top.createEl("button", { text: "返回刷题" }).addEventListener("click", () => this.renderDashboard());
    top.createEl("h1", { text: `题库核验 · ${courseLabel}` });

    if (questions.length === 0) {
      const panel = container.createDiv({ cls: "study-review-panel" });
      panel.createEl("h2", { text: "当前没有待核验题目" });
      panel.createEl("p", {
        text: "如果刚刚修改过题库，可以先返回刷题重新扫描。",
        cls: "study-review-policy",
      });
      return;
    }

    const summary = container.createDiv({ cls: "study-review-panel" });
    summary.createEl("h2", { text: "核验队列" });
    summary.createEl("p", {
      text: `共 ${questions.length} 道待核验。建议优先处理“选项缺失”的选择题，再处理非选择题中疑似选项的例句。`,
      cls: "study-review-policy",
    });

    const list = container.createDiv({ cls: "study-review-verification-list" });
    questions.slice(0, 50).forEach((question, index) => {
      const row = list.createDiv({ cls: "study-review-verification-row" });
      row.createDiv({ text: `${index + 1}. ${question.type}`, cls: "study-review-verification-type" });
      row.createDiv({ text: question.prompt, cls: "study-review-verification-prompt" });
      row.createEl("button", { text: "核验" }).addEventListener("click", () => this.renderVerificationQuestion(question, questions, index));
    });
    if (questions.length > 50) {
      container.createEl("p", {
        text: `仅显示前 50 道；处理后返回队列会继续显示后续题目。`,
        cls: "study-review-policy",
      });
    }
  }

  async renderVerificationQuestion(question, queue = this.plugin.getVerificationQuestions(), index = 0) {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("study-review");

    const top = container.createDiv({ cls: "study-review-meta-row" });
    top.createEl("button", { text: "返回核验队列" }).addEventListener("click", () => this.renderVerificationQueue());
    top.createEl("button", { text: "返回刷题" }).addEventListener("click", () => this.renderDashboard());
    top.createSpan({ text: `第 ${index + 1} / ${queue.length} 道 · ${question.course || "未标注课程"} · ${question.topic || "未标注专题"}` });

    const card = container.createDiv({ cls: "study-review-card" });
    card.createEl("h2", { text: question.type || "题目" });
    card.createDiv({ text: question.prompt, cls: "study-review-question" });
    for (const warning of question.warnings || []) {
      card.createDiv({ text: warning, cls: "study-review-warning" });
    }

    const meta = card.createDiv({ cls: "study-review-audit-meta" });
    meta.createEl("p", { text: `来源题型：${question.rawType || "未标注"}` });
    meta.createEl("p", { text: `解析题型：${question.type || "未标注"}` });
    meta.createEl("p", { text: `来源文件：${question.filePath}` });
    if (question.blockId) meta.createEl("p", { text: `题目块 ID：^${question.blockId}` });

    if ((question.options || []).length > 0) {
      card.createEl("h3", { text: "解析出的选项" });
      const options = card.createEl("ol", { cls: "study-review-audit-options" });
      for (const option of question.options) {
        options.createEl("li", { text: `${option.key}. ${option.text}` });
      }
    } else {
      card.createEl("p", {
        text: "未解析到完整选项。",
        cls: "study-review-warning",
      });
    }

    card.createEl("h3", { text: "参考答案" });
    const answer = card.createDiv({ cls: "study-review-answer" });
    await MarkdownRenderer.renderMarkdown(question.answer || "未解析到参考答案。", answer, question.filePath, this);

    const controls = container.createDiv({ cls: "study-review-panel" });
    controls.createEl("h2", { text: "核验处理" });
    const typeRow = controls.createDiv({ cls: "study-review-course-bar" });
    typeRow.createEl("label", { text: "人工题型" });
    const typeSelect = typeRow.createEl("select", { cls: "study-review-course-select" });
    const typeOptions = [
      ["", "保持当前解析"],
      ["single_choice", "单项选择题"],
      ["multiple_choice", "多项选择题"],
      ["fill_blank", "填空题"],
      ["term_definition", "名词解释"],
      ["short_answer", "简答题"],
      ["essay", "论述题"],
    ];
    for (const [value, label] of typeOptions) {
      const option = typeSelect.createEl("option", { text: label });
      option.value = value;
    }
    typeSelect.value = question.auditRecord?.overrideKind || "";

    const note = controls.createEl("textarea", { cls: "study-review-answer-box study-review-answer-box-compact" });
    note.placeholder = "可选：记录核验依据，例如“原题确为填空，A/B 是例句编号”。";
    note.value = question.auditRecord?.note || "";

    const buttonRow = controls.createDiv({ cls: "study-review-rating-row" });
    buttonRow.createEl("button", { text: "标记已核验" }).addEventListener("click", async () => {
      await this.plugin.saveQuestionAuditRecord(question, { note: note.value });
      new Notice("已标记为人工核验。");
      this.renderVerificationQueue();
    });
    buttonRow.createEl("button", { text: "保存题型覆盖" }).addEventListener("click", async () => {
      if (!typeSelect.value) {
        new Notice("请选择要覆盖的题型。");
        return;
      }
      await this.plugin.saveQuestionAuditRecord(question, { overrideKind: typeSelect.value, note: note.value });
      new Notice("已保存人工题型覆盖。");
      this.renderVerificationQueue();
    });
    buttonRow.createEl("button", { text: "打开原题" }).addEventListener("click", async () => {
      await this.openQuestionSource(question);
    });
    if (index + 1 < queue.length) {
      buttonRow.createEl("button", { text: "跳过，下一题" }).addEventListener("click", () => {
        this.renderVerificationQuestion(queue[index + 1], queue, index + 1);
      });
    }
  }

  async openQuestionSource(question) {
    const file = this.plugin.app.vault.getAbstractFileByPath(question.filePath);
    if (file instanceof TFile) {
      await this.plugin.app.workspace.getLeaf(true).openFile(file);
      return;
    }
    new Notice("未找到原题文件。");
  }

  startDueSession() {
    const size = this.getSessionSize();
    this.startSession("review", this.plugin.getReviewQueue(size));
  }

  startPracticeSession() {
    const size = this.getSessionSize();
    this.startSession("practice", this.plugin.getNewQuestions(size));
  }

  startMistakeSession() {
    const mistakes = this.plugin.getMistakeQuestions();
    this.startSession("review", mistakes.slice(0, this.getSessionSize(mistakes.length)));
  }

  startFocusSession() {
    const focusQuestions = this.plugin.getFocusQuestions();
    const urgentPool = focusQuestions.length > 0
      ? uniqueQuestions([...focusQuestions, ...this.plugin.getMistakeQuestions(), ...this.plugin.getDueQuestions()])
      : uniqueQuestions([...this.plugin.getMistakeQuestions(), ...this.plugin.getDueQuestions(), ...this.plugin.getNewQuestions()]);
    const size = this.getSessionSize(urgentPool.length);
    this.startSession("focus", urgentPool.slice(0, size));
  }

  startExamSession() {
    const active = this.plugin.getActiveQuestions();
    this.startSession("exam", shuffle([...active]).slice(0, this.getSessionSize(active.length)));
  }

  startSession(mode, questions) {
    this.mode = mode;
    this.session = questions;
    this.currentIndex = 0;
    this.answerVisible = false;
    this.correctionOpen = false;
    this.questionMapOpen = false;
    this.sessionDrafts = new Map();
    this.userAnswer = "";
    this.selectedErrorTypes.clear();
    this.renderQuestion();
  }

  saveCurrentDraft() {
    const question = this.session[this.currentIndex];
    if (!question) return;
    this.sessionDrafts.set(question.id, {
      answerVisible: this.answerVisible,
      userAnswer: this.userAnswer,
      selectedErrorTypes: [...this.selectedErrorTypes],
    });
  }

  restoreQuestionDraft(question) {
    const draft = this.sessionDrafts.get(question.id);
    this.answerVisible = Boolean(draft?.answerVisible);
    this.userAnswer = draft?.userAnswer || "";
    this.selectedErrorTypes = new Set(draft?.selectedErrorTypes || []);
  }

  async goToQuestion(index) {
    if (index < 0 || index >= this.session.length || index === this.currentIndex) return;
    this.saveCurrentDraft();
    this.currentIndex = index;
    this.correctionOpen = false;
    this.restoreQuestionDraft(this.session[this.currentIndex]);
    await this.renderQuestion();
  }

  async renderQuestion() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("study-review");

    if (this.session.length === 0) {
      container.createEl("h1", { text: "没有可练习的题目" });
      container.createEl("p", {
        text: "可以先重新扫描题库，或切换到其他课程；也请检查 Markdown 题库文件是否带有 type: question_set。",
        cls: "study-review-empty",
      });
      container.createEl("button", { text: "返回刷题" }).addEventListener("click", () => this.renderDashboard());
      return;
    }

    const question = this.session[this.currentIndex];
    const state = this.plugin.getQuestionState(question.id);
    const policy = getAnswerInputPolicy(this.mode, question.kind);

    const top = container.createDiv({ cls: "study-review-meta-row" });
    top.createEl("button", { text: "返回刷题" }).addEventListener("click", () => this.renderDashboard());
    top.createSpan({
      text: `${modeLabel(this.mode)} · 第 ${this.currentIndex + 1} / ${this.session.length} 题 · ${question.course || "未标注课程"} · ${question.topic || "未标注专题"}`,
    });
    const focusButton = top.createEl("button", {
      text: state.focus ? "移出重点题库" : "加入重点题库",
      cls: state.focus ? "study-review-focus-button is-active" : "study-review-focus-button",
    });
    focusButton.addEventListener("click", async () => {
      await this.plugin.setQuestionFocus(question.id, !state.focus);
      new Notice(state.focus ? "已移出重点题库。" : "已加入重点题库。");
      await this.renderQuestion();
    });
    top.createEl("button", {
      text: this.correctionOpen ? "收起修正" : "修正",
      cls: "study-review-subtle-button",
    }).addEventListener("click", () => {
      this.correctionOpen = !this.correctionOpen;
      this.renderQuestion();
    });

    if (this.correctionOpen) {
      this.renderInlineCorrectionPanel(container, question);
    }

    this.renderQuestionNavigation(container);
    if (this.questionMapOpen) {
      this.renderQuestionMap(container);
    }

    const card = container.createDiv({ cls: "study-review-card" });
    card.createEl("h2", { text: question.type || "题目" });
    card.createDiv({ text: question.prompt, cls: "study-review-question" });
    for (const warning of question.warnings || []) {
      card.createDiv({ text: warning, cls: question.needsReview ? "study-review-warning" : "study-review-correction" });
    }

    const policyEl = card.createDiv({
      text: policy.message,
      cls: policy.emphasis === "strong" ? "study-review-policy study-review-policy-strong" : "study-review-policy",
    });
    policyEl.setAttr("aria-live", "polite");

    this.renderAnswerControl(card, question, policy);

    if (!this.answerVisible) {
      const submit = card.createEl("button", { text: "提交并显示答案" });
      submit.addEventListener("click", () => {
        this.answerVisible = true;
        this.renderQuestion();
      });
      return;
    }

    card.createEl("h3", { text: "我的答案" });
    card.createEl("p", {
      text: formatUserAnswer(question, this.userAnswer) || "未输入答案。",
      cls: this.userAnswer.trim() ? "" : "study-review-empty",
    });

    const answer = card.createDiv({ cls: "study-review-answer" });
    answer.createEl("h3", { text: "参考答案" });
    const correctOptions = formatSelectedOptions(question, question.answerKeys || []);
    if (correctOptions) answer.createEl("p", { text: correctOptions, cls: "study-review-correct-options" });
    await MarkdownRenderer.renderMarkdown(question.answer || "未解析到参考答案。", answer, question.filePath, this);

    if ((question.concepts || []).length > 0) {
      const concepts = card.createDiv({ cls: "study-review-concepts" });
      concepts.createEl("h3", { text: "对应知识点" });
      await MarkdownRenderer.renderMarkdown(question.concepts.map((concept) => `[[${concept}]]`).join("、"), concepts, question.filePath, this);
    }

    const errors = card.createDiv();
    errors.createEl("h3", { text: "错误原因，可多选" });
    const errorRow = errors.createDiv({ cls: "study-review-mode-row" });
    for (const type of ERROR_TYPES) {
      const label = errorRow.createEl("label");
      const checkbox = label.createEl("input", { type: "checkbox" });
      checkbox.checked = this.selectedErrorTypes.has(type);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) this.selectedErrorTypes.add(type);
        else this.selectedErrorTypes.delete(type);
      });
      label.appendText(type);
    }

    const ratingRow = card.createDiv({ cls: "study-review-rating-row" });
    for (const rating of ["forgot", "hard", "basic", "easy"]) {
      ratingRow.createEl("button", { text: RATING_LABELS[rating] }).addEventListener("click", async () => {
        await this.rateCurrentQuestion(question, rating);
      });
    }

    const meta = card.createEl("p", {
      cls: "study-review-policy",
      text: `已练 ${state.practiceCount || state.attempts || 0} 次；当前阶段 ${state.stage || 0}；下次复习 ${state.nextReviewAt || state.due || "尚未安排"}。`,
    });
    meta.setAttr("aria-live", "polite");
  }

  renderInlineCorrectionPanel(container, question) {
    const record = this.plugin.getQuestionAuditRecord(question.id) || {};
    const panel = container.createDiv({ cls: "study-review-inline-correction" });
    const header = panel.createDiv({ cls: "study-review-inline-correction-header" });
    header.createEl("strong", { text: "人工修正" });
    header.createSpan({ text: "仅记录题型/核验修正；原题 Markdown 不会被自动改写。" });

    const meta = panel.createDiv({ cls: "study-review-audit-meta" });
    meta.createEl("p", { text: `当前解析：${question.type || "题目"}` });
    meta.createEl("p", { text: `来源文件：${question.filePath}` });

    const typeRow = panel.createDiv({ cls: "study-review-course-bar" });
    typeRow.createEl("label", { text: "题型覆盖" });
    const typeSelect = typeRow.createEl("select", { cls: "study-review-course-select" });
    const options = [
      ["", "保持当前解析"],
      ["single_choice", "单项选择题"],
      ["multiple_choice", "多项选择题"],
      ["fill_blank", "填空题"],
      ["term_definition", "名词解释"],
      ["short_answer", "简答题"],
      ["essay", "论述题"],
    ];
    for (const [value, label] of options) {
      const option = typeSelect.createEl("option", { text: label });
      option.value = value;
    }
    typeSelect.value = record.overrideKind || "";

    const note = panel.createEl("textarea", { cls: "study-review-answer-box study-review-answer-box-compact" });
    note.placeholder = "可选：记录题型误判、答案缺失、选项异常、来源问题等。";
    note.value = record.note || "";

    const actions = panel.createDiv({ cls: "study-review-inline-correction-actions" });
    actions.createEl("button", { text: "保存修正" }).addEventListener("click", async () => {
      await this.plugin.saveQuestionAuditRecord(question, {
        overrideKind: typeSelect.value,
        note: note.value || "刷题时人工核验。",
      });
      this.refreshSessionQuestion(question.id);
      this.correctionOpen = false;
      new Notice(typeSelect.value ? "已保存题型修正。" : "已标记为人工核验。");
      await this.renderQuestion();
    });
    actions.createEl("button", { text: "打开原题" }).addEventListener("click", async () => {
      await this.openQuestionSource(question);
    });
    actions.createEl("button", { text: "取消" }).addEventListener("click", () => {
      this.correctionOpen = false;
      this.renderQuestion();
    });
  }

  refreshSessionQuestion(questionId) {
    const updated = this.plugin.questions.find((question) => question.id === questionId);
    if (!updated) return;
    this.session = this.session.map((question) => (question.id === questionId ? updated : question));
  }

  renderQuestionNavigation(container) {
    const nav = container.createDiv({ cls: "study-review-question-nav" });
    const previous = nav.createEl("button", { text: "上一题" });
    previous.disabled = this.currentIndex === 0;
    previous.addEventListener("click", () => this.goToQuestion(this.currentIndex - 1));

    nav.createSpan({
      text: `${this.currentIndex + 1} / ${this.session.length}`,
      cls: "study-review-question-position",
    });

    const next = nav.createEl("button", { text: "下一题" });
    next.disabled = this.currentIndex >= this.session.length - 1;
    next.addEventListener("click", () => this.goToQuestion(this.currentIndex + 1));

    nav.createEl("button", {
      text: this.questionMapOpen ? "收起题目地图" : "题目地图",
      cls: "study-review-subtle-button",
    }).addEventListener("click", () => {
      this.saveCurrentDraft();
      this.questionMapOpen = !this.questionMapOpen;
      this.renderQuestion();
    });
  }

  renderQuestionMap(container) {
    const map = container.createDiv({ cls: "study-review-question-map" });
    for (const [index, question] of this.session.entries()) {
      const draft = this.sessionDrafts.get(question.id);
      const button = map.createEl("button", {
        text: String(index + 1),
        cls: [
          "study-review-map-item",
          index === this.currentIndex ? "is-current" : "",
          draft?.userAnswer ? "has-answer" : "",
          draft?.answerVisible ? "has-seen-answer" : "",
        ].filter(Boolean).join(" "),
      });
      button.title = `${question.type || "题目"}：${question.prompt}`;
      button.addEventListener("click", () => this.goToQuestion(index));
    }
  }

  renderAnswerControl(card, question, policy) {
    if (question.kind === "single_choice" || question.kind === "multiple_choice" || question.kind === "choice_unknown") {
      const selected = new Set(extractAnswerKeys(this.userAnswer));
      const choices = card.createDiv({ cls: "study-review-options" });
      for (const option of question.options || []) {
        const label = choices.createEl("label", { cls: "study-review-option" });
        const input = label.createEl("input", { type: question.kind === "single_choice" ? "radio" : "checkbox" });
        if (question.kind === "single_choice") input.name = `study-review-${question.id}`;
        input.checked = selected.has(option.key);
        input.addEventListener("change", () => {
          if (question.kind === "single_choice") {
            this.userAnswer = input.checked ? option.key : "";
            return;
          }
          if (input.checked) selected.add(option.key);
          else selected.delete(option.key);
          this.userAnswer = [...selected].sort().join("");
        });
        label.createSpan({ text: option.key, cls: "study-review-option-key" });
        label.createSpan({ text: option.text, cls: "study-review-option-text" });
      }
      return;
    }

    const answerInput = card.createEl("textarea", {
      cls: question.kind === "fill_blank" || question.kind === "term_definition"
        ? "study-review-answer-box study-review-answer-box-compact"
        : "study-review-answer-box",
    });
    answerInput.placeholder = policy.emphasis === "strong" ? "建议在这里输入完整答案，再点击提交。" : "可选：输入你的答案，方便之后复盘。";
    answerInput.value = this.userAnswer;
    answerInput.addEventListener("input", () => {
      this.userAnswer = answerInput.value;
    });
  }

  async rateCurrentQuestion(question, rating) {
    this.saveCurrentDraft();
    await this.plugin.recordAttempt(question, {
      rating,
      mode: this.mode,
      answeredAt: today(),
      userAnswer: this.userAnswer,
      errorTypes: [...this.selectedErrorTypes],
    });

    this.currentIndex += 1;
    this.correctionOpen = false;

    if (this.currentIndex >= this.session.length) {
      new Notice("刷题：本次练习完成。");
      await this.renderDashboard();
    } else {
      this.restoreQuestionDraft(this.session[this.currentIndex]);
      await this.renderQuestion();
    }
  }
}

class StudyReviewSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: this.plugin.t("settingsTitle") });

    new Setting(containerEl)
      .setName(this.plugin.t("interfaceLanguage"))
      .setDesc(this.plugin.t("interfaceLanguageDesc"))
      .addDropdown((dropdown) => {
        for (const [value, label] of LANGUAGE_OPTIONS) {
          dropdown.addOption(value, label);
        }
        dropdown.setValue(this.plugin.settings.interfaceLanguage || DEFAULT_SETTINGS.interfaceLanguage);
        dropdown.onChange(async (value) => {
          this.plugin.settings.interfaceLanguage = value;
          await this.plugin.saveSettings();
          this.display();
          for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) {
            await leaf.view?.renderDashboard?.();
          }
        });
      });

    new Setting(containerEl)
      .setName(this.plugin.t("questionRoot"))
      .setDesc(this.plugin.t("questionRootDesc"))
      .addText((text) =>
        text.setValue(this.plugin.settings.questionRoot).onChange(async (value) => {
          this.plugin.settings.questionRoot = value.trim() || DEFAULT_SETTINGS.questionRoot;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName(this.plugin.t("selectedCourse"))
      .setDesc(this.plugin.t("selectedCourseDesc"))
      .addDropdown((dropdown) => {
        dropdown.addOption("", this.plugin.t("allCourses", { count: this.plugin.questions.length }));
        for (const course of this.plugin.getCourseOptions()) {
          dropdown.addOption(course.value, this.plugin.t("courseWithCount", { label: course.label, count: course.count }));
        }
        dropdown.setValue(this.plugin.settings.selectedCourse || "");
        dropdown.onChange(async (value) => {
          await this.plugin.setSelectedCourse(value);
        });
      });

    new Setting(containerEl)
      .setName(this.plugin.t("errorLogPath"))
      .setDesc(this.plugin.t("errorLogPathDesc"))
      .addText((text) =>
        text.setValue(this.plugin.settings.errorLogPath).onChange(async (value) => {
          this.plugin.settings.errorLogPath = value.trim() || DEFAULT_SETTINGS.errorLogPath;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName(this.plugin.t("defaultSessionSize"))
      .setDesc(this.plugin.t("defaultSessionSizeDesc"))
      .addText((text) =>
        text.setValue(String(this.plugin.settings.defaultSessionSize)).onChange(async (value) => {
          const parsed = Number.parseInt(value, 10);
          this.plugin.settings.defaultSessionSize = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SETTINGS.defaultSessionSize;
          await this.plugin.saveSettings();
        }),
      );

    this.addToggle(containerEl, "showTotalProgress", "showTotalProgressDesc", "showTotalProgress");
    this.addToggle(containerEl, "enableEbbinghausReview", "enableEbbinghausReviewDesc", "enableEbbinghausReview");
    this.addToggle(containerEl, "showQuestionTypeStats", "showQuestionTypeStatsDesc", "showQuestionTypeStats");
    this.addToggle(containerEl, "showQuestionCheckDetails", "showQuestionCheckDetailsDesc", "showQuestionCheckDetails");
    this.addToggle(containerEl, "showUsageGuide", "showUsageGuideDesc", "showUsageGuide");
    this.addToggle(containerEl, "autoScanOnStartup", "autoScanOnStartupDesc", "autoScanOnStartup");
    this.addToggle(containerEl, "autoValidateAfterScan", "autoValidateAfterScanDesc", "autoValidateAfterScan");
  }

  addToggle(containerEl, nameKey, descKey, key) {
    new Setting(containerEl)
      .setName(this.plugin.t(nameKey))
      .setDesc(this.plugin.t(descKey))
      .addToggle((toggle) =>
        toggle.setValue(Boolean(this.plugin.settings[key])).onChange(async (value) => {
          this.plugin.settings[key] = Boolean(value);
          await this.plugin.saveSettings();
        }),
      );
  }
}

function replaceGeneratedBlock(markdown, generated, marker) {
  const begin = `<!-- ${marker}_BEGIN -->`;
  const end = `<!-- ${marker}_END -->`;
  const pattern = new RegExp(`${escapeRegExp(begin)}[\\s\\S]*?${escapeRegExp(end)}\\n?`, "m");
  if (pattern.test(markdown)) return markdown.replace(pattern, generated);
  return `${markdown.trimEnd()}\n\n${generated}`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function shuffle(values) {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [values[index], values[randomIndex]] = [values[randomIndex], values[index]];
  }
  return values;
}

function uniqueQuestions(questions) {
  const seen = new Set();
  return questions.filter((question) => {
    if (!question || seen.has(question.id)) return false;
    seen.add(question.id);
    return true;
  });
}

function modeLabel(mode) {
  if (mode === "focus") return "重点题库";
  if (mode === "review") return "错题/到期复习";
  if (mode === "exam") return "模拟考试";
  return "日常练习";
}

function formatSelectedOptions(question, keys) {
  const selected = new Set(keys || []);
  return (question.options || [])
    .filter((option) => selected.has(option.key))
    .map((option) => `${option.key}. ${option.text}`)
    .join("；");
}

function formatUserAnswer(question, value) {
  const answer = String(value || "").trim();
  if (!answer) return "";
  if (question.kind === "single_choice" || question.kind === "multiple_choice" || question.kind === "choice_unknown") {
    return formatSelectedOptions(question, extractAnswerKeys(answer)) || answer;
  }
  return answer;
}

function questionLink(question) {
  if (question.hasBlockId && question.blockId) return `[[${question.filePath}#^${question.blockId}]]`;
  return `[[${question.filePath}#${question.heading || question.prompt}]]`;
}

module.exports = StudyReviewEnginePlugin;
module.exports.default = StudyReviewEnginePlugin;
