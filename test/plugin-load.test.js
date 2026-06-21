const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

test("main plugin module can load and run onload with a minimal Obsidian host", async () => {
  class Plugin {
    constructor() {
      this.app = createAppMock();
      this.commands = [];
    }
    async loadData() {
      return {};
    }
    async saveData() {}
    registerView() {}
    addRibbonIcon() {}
    addCommand(command) {
      this.commands.push(command);
    }
    addSettingTab() {}
  }
  class ItemView {}
  class PluginSettingTab {}
  class TFile {}

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "obsidian") {
      return {
        ItemView,
        MarkdownRenderer: { renderMarkdown: async () => {} },
        Notice: class Notice {},
        Plugin,
        PluginSettingTab,
        Setting: class Setting {},
        TFile,
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[require.resolve("../main")];
    const PluginClass = require("../main");
    assert.equal(PluginClass.default, PluginClass);
    const plugin = new PluginClass();
    await plugin.onload();
    assert.equal(plugin.questions.length, 1);
    assert.equal(plugin.settings.interfaceLanguage, "zh-CN");
    assert.equal(plugin.settings.stateFolder, ".obsidian/plugins/study-review");
    assert.deepEqual(plugin.commands.map((command) => command.name), ["打开刷题", "扫描题库"]);

    const englishPlugin = new PluginClass();
    englishPlugin.loadData = async () => ({ interfaceLanguage: "en" });
    await englishPlugin.onload();
    assert.deepEqual(englishPlugin.commands.map((command) => command.name), ["Open Practice", "Scan Question Bank"]);
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve("../main")];
  }

  function createAppMock() {
    const files = [
      new TFile(),
    ];
    files[0].path = "01_Courses/Test/03_题库/QB01.md";
    const adapterFiles = new Map();

    return {
      vault: {
        adapter: {
          exists: async (path) => adapterFiles.has(path) || path === ".obsidian" || path === ".obsidian/plugins" || path === ".obsidian/plugins/study-review",
          mkdir: async (path) => adapterFiles.set(path, ""),
          read: async (path) => adapterFiles.get(path),
          write: async (path, content) => adapterFiles.set(path, content),
        },
        getMarkdownFiles: () => files,
        cachedRead: async () => `---
type: question_set
course: Test
topic: Smoke
---

## 简答题

### Smoke question?
^q-smoke-001

> [!answer]- Answer
> Smoke answer.
`,
        getAbstractFileByPath: () => null,
        createFolder: async () => {},
        create: async () => {},
        modify: async () => {},
      },
      workspace: {
        detachLeavesOfType: () => {},
      },
    };
  }
});
