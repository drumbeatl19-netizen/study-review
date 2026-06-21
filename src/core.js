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

module.exports = {
  ERROR_TYPES,
  RATING_LABELS,
  REVIEW_INTERVALS,
  UNMARKED_COURSE,
  applyAuditRecord,
  buildCourseOptions,
  classifyQuestionType,
  conceptLinkTarget,
  createAuditRecord,
  extractAnswerKeys,
  extractMarkdownTitle,
  extractWikiLinks,
  filterQuestionsByCourse,
  getQuestionCourseKey,
  getAnswerInputPolicy,
  isChoiceKind,
  inferCourseFromPath,
  inferCourseRoot,
  isDue,
  isPriorityQuestion,
  matchConceptLinksForQuestion,
  getReviewStatus,
  normalizeVaultPath,
  normalizeConceptTitleFromPath,
  normalizeQuestionState,
  parseQuestionContent,
  questionKindLabel,
  parseFrontmatter,
  parseQuestionSet,
  scheduleNextReview,
  slugifyPath,
  summarizeQuestionAudit,
  summarizeReviewProgress,
  today,
  updateQuestionState,
};
