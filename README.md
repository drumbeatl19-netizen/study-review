# 刷题

刷题是一个 Obsidian 本地 Markdown 题库刷题插件，适合把课程复习资料整理成可扫描、可练习、可追踪进度的本地题库。

插件不依赖云端服务。题目、练习记录、错题状态和复习计划默认都保存在当前 Vault 内。

## 主要功能

- 扫描 `type: question_set` 的 Markdown 题库文件。
- 支持按课程选择题库，并设置每次练习题量。
- 支持新题、错题、重点题和模拟练习。
- 首页显示当前题库、今日到期、未练、错题等基础状态。
- 总进度统计：已练习、掌握、待巩固、未开始和进度条。
- 自评后记录练习状态，并按艾宾浩斯间隔安排下次复习。
- 复习抽题优先级：今日到期题、错题、重点题、未练新题。
- 支持题库扫描、题库校验、题型识别和非破坏式题型修正。
- 设置页可切换简体中文、繁体中文和英文界面。
- 设置页可控制总进度、艾宾浩斯复习、题型统计、题库检查详情、使用说明、启动扫描等功能开关。

## 手动安装

1. 下载或构建插件文件。
2. 在你的 Vault 中创建目录：

```text
.obsidian/plugins/study-review/
```

3. 将以下文件复制进去：

```text
main.js
manifest.json
styles.css
```

4. 重新加载 Obsidian。
5. 在设置里的“第三方插件”中启用“刷题”。

## 题库 Markdown 格式示例

```markdown
---
type: question_set
course: 外国文学史
topic: 文艺复兴文学
source: 自行整理
---

## 简答题

### 简述文艺复兴文学的人文主义精神。
^fl-ren-001

**题目**

请从人的价值、现实生活和代表作家三个角度简要说明。

> [!answer]- 答案要点
> - 重视人的价值和尊严。
> - 反对中世纪神学对思想的束缚。
> - 关注现实生活和个体精神。
> - 可联系莎士比亚、薄伽丘等作家。
```

更多格式说明见 [docs/题库格式.md](docs/%E9%A2%98%E5%BA%93%E6%A0%BC%E5%BC%8F.md)。

## 开发运行

```bash
npm install
npm test
npm run check
```

当前仓库是纯 JavaScript 插件，没有 TypeScript 构建链。`npm run check` 会对 `main.js` 和 `src/core.js` 做 Node 语法检查。

## 构建方式

```bash
npm run build
```

当前 `build` 等价于语法检查。仓库根目录中的 `main.js`、`manifest.json` 和 `styles.css` 就是 Obsidian 手动安装所需文件。

## 隐私说明

插件默认只读写当前 Obsidian Vault 中的本地文件：

- 读取 Markdown 题库和概念笔记。
- 写入本地复习状态文件。
- 写入本地错题索引文件。

插件本身不上传用户数据，不内置远程同步服务，也不需要 API Key。是否通过 Obsidian Sync、Git 或其他第三方工具同步 Vault，由用户自行决定。

## 商业说明

本插件以 MIT License 开源。课程知识库定制服务、成品课程包、远程安装或资料整理服务不包含在本开源仓库中，需另行交付。

## 文档与模板

- [题库格式](docs/%E9%A2%98%E5%BA%93%E6%A0%BC%E5%BC%8F.md)
- [自行整理课程指南](docs/%E8%87%AA%E8%A1%8C%E6%95%B4%E7%90%86%E8%AF%BE%E7%A8%8B%E6%8C%87%E5%8D%97.md)
- [常见问题](docs/%E5%B8%B8%E8%A7%81%E9%97%AE%E9%A2%98.md)
- [模板目录](templates/)
- [原创示例课程](examples/%E5%A4%96%E5%9B%BD%E6%96%87%E5%AD%A6%E5%8F%B2-demo/)

## 默认本地文件

插件默认使用以下路径保存状态：

```text
.obsidian/plugins/study-review/review-state.json
.obsidian/plugins/study-review/session-history.json
```

这些运行时状态文件不应提交到公开仓库。
