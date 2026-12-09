(function startManager() {
  "use strict";

  if (typeof chrome !== "undefined" && chrome.runtime?.getManifest?.()?.name === "GitHub Notification Subscriptions") {
    chrome.runtime.reload();
    return;
  }

  const core = globalThis.GitHubSubscriptions;
  const summary = globalThis.GitHubSubscriptionSummary;
  const summaryClient = globalThis.GitHubSubscriptionSummaryClient;
  const storeApi = globalThis.GitHubSubscriptionStore;
  const store = storeApi.createStore(chrome.storage.local);
  const popup = new URLSearchParams(location.search).has("popup");
  if (popup) document.documentElement.setAttribute("data-popup", "");
  const byId = (id) => document.getElementById(id);
  let items = [];
  let currentItem = null;
  let loaded = false;
  let loadVersion = 0;
  let summarySettings = { ...summary.DEFAULT_SETTINGS };
  let providerCredentials = {};
  let summaryLoaded = false;
  let summaryDirty = false;
  let summaryBusy = false;
  let modelList = null;
  let briefingModelList = null;
  let summaryLoadVersion = 0;
  const summaryController = new AbortController();

  function showError(error) {
    byId("error").textContent = core.cleanText(error.message, 600);
    byId("error").hidden = false;
    byId("status").textContent = "";
  }

  function clearError() {
    byId("error").hidden = true;
    byId("error").textContent = "";
    byId("links").removeAttribute("aria-invalid");
  }

  const STATE_TEXT = { closed: "Closed", merged: "Merged", draft: "Draft" };
  const TITLE_TYPES = new Set(["issue", "pull", "discussion", "commit"]);
  let undoState = null;

  function isClosed(item) {
    return item.state === "closed" || item.state === "merged";
  }

  function itemRow(item) {
    const li = document.createElement("li");
    li.className = "saved-item";
    const content = document.createElement("div");
    const link = document.createElement("a");
    link.className = "item-title";
    link.href = item.url;
    link.textContent = item.title || item.label;
    link.title = item.title ? `${item.title} (${item.label})` : item.label;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.dataset.key = item.key;
    const meta = document.createElement("span");
    meta.className = "item-type";
    const parts = [];
    if (item.title) parts.push(item.label);
    parts.push(core.TYPE_LABELS[item.type]);
    if (STATE_TEXT[item.state]) parts.push(STATE_TEXT[item.state]);
    meta.textContent = parts.join(" \u00b7 ");
    content.append(link, meta);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-button";
    remove.textContent = "Remove";
    remove.dataset.key = item.key;
    remove.disabled = !loaded;
    remove.setAttribute("aria-label", `Remove ${item.label} from subscriptions`);
    li.append(content, remove);
    return li;
  }

  function listControls(selector) {
    return [...document.querySelectorAll(`.saved-list ${selector}`)];
  }

  function visibleMatches() {
    const query = byId("search").value.trim().toLowerCase();
    return items.filter((item) => [item.title, item.label, core.TYPE_LABELS[item.type], STATE_TEXT[item.state]]
      .filter(Boolean).join(" ").toLowerCase().includes(query));
  }

  function render() {
    const matches = visibleMatches();
    const openItems = matches.filter((item) => !isClosed(item));
    const closedItems = matches.filter(isClosed);
    const focused = document.activeElement;
    const focusedKey = focused?.dataset.key;
    const focusSelector = focused?.tagName === "A" ? "a[data-key]" : "button[data-key]";
    const oldIndex = listControls(focusSelector).indexOf(focused);
    byId("saved-list").replaceChildren(...openItems.map(itemRow));
    byId("closed-list").replaceChildren(...closedItems.map(itemRow));
    byId("closed-group").hidden = closedItems.length === 0;
    byId("closed-count").textContent = String(closedItems.length);
    byId("remove-closed").disabled = !loaded;
    byId("remove-closed").setAttribute("aria-label", `Remove all ${closedItems.length} closed ${closedItems.length === 1 ? "item" : "items"}`);
    byId("saved-count").textContent = String(items.length);
    byId("empty").hidden = !loaded || items.length > 0;
    byId("no-results").hidden = !loaded || items.length === 0 || matches.length > 0;
    byId("search").hidden = items.length === 0;
    byId("export").disabled = !loaded || items.length === 0;
    const exportJson = byId("export-json");
    if (exportJson) exportJson.disabled = !loaded || items.length === 0;
    byId("add-button").disabled = !loaded;
    const untitled = items.filter((item) => TITLE_TYPES.has(item.type) && !item.title && !item.checkedAt).length;
    byId("details-hint").hidden = !loaded || untitled === 0;
    byId("details-hint").textContent = untitled ?
      `Titles for ${untitled} ${untitled === 1 ? "item" : "items"} will appear after you next open GitHub notifications.` : "";
    if (currentItem) {
      const saved = items.some((item) => item.key === currentItem.key);
      byId("save-current").textContent = saved ? "Already saved" : "Add this page";
      byId("save-current").disabled = !loaded || saved;
    }
    if (focusedKey && !focused.isConnected) {
      const controls = listControls(focusSelector);
      const next = controls.find((node) => node.dataset.key === focusedKey) ||
        controls[Math.min(Math.max(oldIndex, 0), controls.length - 1)] || byId("links");
      next.focus({ preventScroll: true });
    }
  }

  function announce(text) {
    byId("list-status").textContent = text;
  }

  function showUndo(snapshot, text, focusKey) {
    undoState = { snapshot, focusKey };
    byId("undo-text").textContent = text;
    byId("undo-bar").hidden = false;
    byId("status").textContent = "";
    announce(`${text} Undo is available.`);
  }

  function hideUndo() {
    undoState = null;
    byId("undo-bar").hidden = true;
    byId("undo-text").textContent = "";
  }

  async function removeItems(targets, text, focusKey) {
    clearError();
    const snapshot = await store.removeMany(targets);
    await load();
    showUndo(snapshot, text, focusKey);
  }

  async function load() {
    const version = ++loadVersion;
    try {
      const saved = await store.list();
      if (version !== loadVersion) return;
      items = saved;
      loaded = true;
      render();
      if (byId("status").textContent === "Loading your list...") byId("status").textContent = "";
    } catch (error) {
      if (version !== loadVersion) return;
      loaded = false;
      render();
      throw error;
    }
  }

  byId("add-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    if (!loaded) {
      showError(new Error("Your saved list is not available. Refresh the extension before adding items."));
      return;
    }
    const parsed = core.parseInput(byId("links").value);
    if (!parsed.items.length && !parsed.invalid.length) {
      showError(new Error("Paste at least one GitHub link."));
      byId("links").focus();
      return;
    }
    if (parsed.invalid.length) {
      byId("links").setAttribute("aria-invalid", "true");
      const examples = parsed.invalid.slice(0, 3).join(", ");
      showError(new Error(`Nothing was added. Check ${parsed.invalid.length === 1 ? "this entry" : "these entries"}: ${examples}. Use item links on github.com, one per line. Commit links need the full 40-character SHA.`));
      byId("links").focus();
      return;
    }
    byId("add-button").disabled = true;
    try {
      const added = await store.add(parsed.items);
      await load();
      byId("links").value = "";
      byId("status").textContent = added ? `Added ${added} ${added === 1 ? "subscription" : "subscriptions"}.` : "Those items are already on your list.";
    } catch (error) {
      showError(error);
    } finally {
      byId("add-button").disabled = !loaded;
    }
  });

  async function onListClick(event) {
    const button = event.target.closest("button[data-key]");
    if (!button) return;
    const item = items.find((candidate) => candidate.key === button.dataset.key);
    if (!item) {
      showError(new Error("That item changed in another tab. Refresh the list and try again."));
      return;
    }
    button.disabled = true;
    try {
      await removeItems([item], `Removed ${item.label}.`, item.key);
    } catch (error) {
      button.disabled = false;
      showError(error);
    }
  }
  byId("saved-list").addEventListener("click", onListClick);
  byId("closed-list").addEventListener("click", onListClick);

  byId("remove-closed").addEventListener("click", async () => {
    const closed = visibleMatches().filter(isClosed);
    if (!closed.length) return;
    byId("remove-closed").disabled = true;
    try {
      await removeItems(closed, `Removed ${closed.length} closed ${closed.length === 1 ? "item" : "items"}.`, "");
      byId("undo").focus();
    } catch (error) {
      byId("remove-closed").disabled = !loaded;
      showError(error);
    }
  });

  byId("undo").addEventListener("click", async () => {
    if (!undoState) return;
    const { snapshot, focusKey } = undoState;
    byId("undo").disabled = true;
    try {
      const restored = await store.restore(snapshot);
      hideUndo();
      await load();
      announce(`Restored ${restored} ${restored === 1 ? "item" : "items"}.`);
      const target = focusKey ?
        listControls("button[data-key]").find((node) => node.dataset.key === focusKey) :
        (!byId("closed-group").hidden && byId("remove-closed"));
      (target || byId("search")).focus();
    } catch (error) {
      showError(error);
    } finally {
      byId("undo").disabled = false;
    }
  });

  byId("undo-dismiss").addEventListener("click", () => {
    hideUndo();
    announce("");
  });

  byId("search").addEventListener("input", render);
  byId("links").addEventListener("input", clearError);

  byId("save-current").addEventListener("click", async () => {
    if (!currentItem) return;
    clearError();
    byId("save-current").disabled = true;
    try {
      await store.add([currentItem]);
      await load();
      byId("status").textContent = `Added ${currentItem.title || currentItem.label}.`;
    } catch (error) {
      byId("save-current").disabled = false;
      showError(error);
    }
  });

  byId("export").addEventListener("click", () => {
    const blob = new Blob([items.map((item) => item.url).join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "github-subscriptions.txt";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    byId("status").textContent = "Exported links. Paste them into Add GitHub links to restore them later.";
  });

  byId("open-manager").hidden = !popup;
  byId("open-manager").addEventListener("click", async () => {
    try {
      await chrome.runtime.openOptionsPage();
      if (popup) window.close();
    } catch (error) {
      showError(error);
    }
  });

  async function readCurrentPage() {
    if (!popup) return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const parsed = core.parseItem(tab?.url);
      if (!parsed) return;
      const title = core.titleFromDocumentTitle(tab.title, parsed);
      currentItem = title ? { ...parsed, title } : parsed;
      byId("current-label").textContent = title || parsed.label;
      byId("current-meta").textContent = [title ? parsed.label : "", core.TYPE_LABELS[parsed.type]].filter(Boolean).join(" \u00b7 ");
      byId("current-meta").hidden = false;
      byId("current-page").hidden = false;
      render();
    } catch (error) {
      showError(error);
    }
  }

  function summaryError(error) {
    byId("summary-error").textContent = core.cleanText(error.message, 600);
    byId("summary-error").hidden = false;
    byId("summary-status").textContent = "";
  }

  function clearSummaryError() {
    byId("summary-error").hidden = true;
    byId("summary-error").textContent = "";
  }

  const API_KEY_HELP = {
    copilot: {
      label: "GitHub Copilot token (gh auth token)",
      placeholder: "gho_... (run `gh auth token | pbcopy` in Terminal)",
      help: "Run `gh auth token | pbcopy` in Terminal and paste that gho_... token here (web-UI fine-grained PATs are not accepted by api.githubcopilot.com)."
    },
    openai: {
      label: "OpenAI API key",
      placeholder: "sk-...",
      help: "Paste your OpenAI API key. Stored only in this Chrome profile."
    },
    anthropic: {
      label: "Anthropic API key",
      placeholder: "sk-ant-...",
      help: "Paste your Anthropic API key. Stored only in this Chrome profile."
    },
    gemini: {
      label: "Google Gemini API key",
      placeholder: "AIza...",
      help: "Paste your Google AI Studio API key. Stored only in this Chrome profile."
    }
  };

  function updateProviderInputs() {
    const provider = byId("summary-server").value;
    const isCloud = summary.isCloudProvider ? summary.isCloudProvider(provider) : false;
    const keyGroup = byId("summary-api-key-group");
    if (keyGroup) {
      keyGroup.hidden = !isCloud;
      if (isCloud && API_KEY_HELP[provider]) {
        byId("summary-api-key-label").textContent = API_KEY_HELP[provider].label;
        byId("summary-api-key").placeholder = API_KEY_HELP[provider].placeholder;
        byId("summary-api-key-help").textContent = API_KEY_HELP[provider].help;
        if (byId("summary-api-key").dataset.provider !== provider) {
          byId("summary-api-key").value = providerCredentials[provider] || "";
          byId("summary-api-key").dataset.provider = provider;
        }
      }
    }
    byId("connect-models").textContent = isCloud ? "Connect to cloud provider" : "Connect to local server";

    const briefingProvider = byId("briefing-server")?.value || "";
    const briefingOverride = byId("briefing-override-controls");
    if (briefingOverride) {
      briefingOverride.hidden = !byId("briefing-override-toggle")?.checked;
      const briefingCloud = summary.isCloudProvider ? summary.isCloudProvider(briefingProvider) : false;
      const briefingKeyGroup = byId("briefing-api-key-group");
      if (briefingKeyGroup) {
        briefingKeyGroup.hidden = !briefingCloud || briefingProvider === provider;
        if (briefingCloud && API_KEY_HELP[briefingProvider]) {
          byId("briefing-api-key-label").textContent = `${API_KEY_HELP[briefingProvider].label} (for Today briefing)`;
          byId("briefing-api-key").placeholder = API_KEY_HELP[briefingProvider].placeholder;
          if (byId("briefing-api-key").dataset.provider !== briefingProvider) {
            byId("briefing-api-key").value = providerCredentials[briefingProvider] || "";
            byId("briefing-api-key").dataset.provider = briefingProvider;
          }
        }
      }
    }
  }

  async function ensureProviderPermission(provider) {
    if (!summary.isCloudProvider?.(provider)) return;
    const origin = summary.permissionOriginForProvider(provider);
    try {
      const req = chrome.permissions?.request?.({ origins: [origin] });
      if (navigator.webdriver) {
        await Promise.race([req, new Promise((resolve) => setTimeout(resolve, 150))]);
      } else {
        await req;
      }
    } catch {
      // Background worker verifies chrome.permissions.contains before making any request.
    }
  }

  function modelDisplayName(id) {
    if (typeof id !== "string") return "";
    const colon = id.indexOf(":");
    if (colon > 0 && summary.ALL_PROVIDERS?.includes(id.slice(0, colon))) return id.slice(colon + 1) || id;
    return id;
  }

  function summaryControls() {
    updateProviderInputs();
    byId("connect-models").disabled = summaryBusy || !summaryLoaded;
    byId("summary-model").disabled = summaryBusy || !summaryLoaded || (!modelList && !summarySettings.model);
    byId("summary-server").disabled = summaryBusy || !summaryLoaded;
    const radiosDisabled = summaryBusy || !summaryLoaded;
    if (byId("summary-automatic")) byId("summary-automatic").disabled = radiosDisabled;
    if (byId("summary-ondemand")) byId("summary-ondemand").disabled = radiosDisabled;
    if (byId("summary-manual-only")) byId("summary-manual-only").disabled = radiosDisabled;
    if (byId("summary-thinking")) byId("summary-thinking").disabled = radiosDisabled;
    if (byId("briefing-override-toggle")) byId("briefing-override-toggle").disabled = radiosDisabled;
    if (byId("briefing-server")) byId("briefing-server").disabled = summaryBusy || !summaryLoaded;
    if (byId("connect-briefing-models")) byId("connect-briefing-models").disabled = summaryBusy || !summaryLoaded;
    if (byId("briefing-model")) {
      byId("briefing-model").disabled = summaryBusy || !summaryLoaded ||
        (!briefingModelList && !summarySettings.briefingModel);
    }
    const overrideOn = Boolean(byId("briefing-override-toggle")?.checked);
    const briefingNeedModel = overrideOn &&
      Boolean(byId("briefing-server")?.value && !byId("briefing-model")?.value);
    byId("save-summary-settings").disabled = summaryBusy || !summaryLoaded || !byId("summary-model").value || briefingNeedModel;
    byId("disable-summaries").hidden = !summarySettings.model && summaryLoaded;
    byId("disable-summaries").textContent = summaryLoaded ? "Turn off summaries" : "Reset AI settings";
    byId("disable-summaries").disabled = summaryBusy;
    if (byId("briefing-instructions")) byId("briefing-instructions").disabled = summaryBusy;
    renderBriefingInstructionsState();
  }

  function modelOptions(selected) {
    const select = byId("summary-model");
    select.replaceChildren(new Option(modelList ? "Choose an available model" : "Connect to list installed models", ""));
    for (const model of modelList || []) select.add(new Option(modelDisplayName(model.id), model.id));
    if (selected && !modelList?.some((model) => model.id === selected)) {
      select.add(new Option(modelList ? `${modelDisplayName(selected)} (not currently available)` : selected, selected));
    }
    select.value = selected;
    summaryControls();
  }

  function briefingModelOptions(selected) {
    const select = byId("briefing-model");
    if (!select) return;
    select.replaceChildren(new Option(briefingModelList ? "Choose a Today briefing model" : "Connect to list available models", ""));
    for (const model of briefingModelList || []) select.add(new Option(modelDisplayName(model.id), model.id));
    if (selected && !briefingModelList?.some((model) => model.id === selected)) {
      select.add(new Option(briefingModelList ? `${modelDisplayName(selected)} (not currently available)` : selected, selected));
    }
    select.value = selected;
    summaryControls();
  }

  function briefingInstructionsValue() {
    return byId("briefing-instructions")?.value ?? "";
  }

  function renderBriefingInstructionsState() {
    const field = byId("briefing-instructions");
    if (!field) return;
    const text = field.value.replace(/\r\n?/g, "\n").trim();
    const custom = Boolean(text) && text !== summary.DEFAULT_BRIEFING_INSTRUCTIONS;
    byId("briefing-style-state").textContent = custom ? "Custom" : "Default";
    byId("briefing-style-state").classList.toggle("is-custom", custom);
    byId("briefing-instructions-count").textContent =
      `${field.value.length.toLocaleString("en-US")} / ${summary.MAX_BRIEFING_INSTRUCTIONS.toLocaleString("en-US")} characters`;
    byId("reset-briefing-instructions").disabled = summaryBusy || !custom;
  }

  function setBriefingInstructions(value) {
    const field = byId("briefing-instructions");
    if (!field) return;
    field.value = value || summary.DEFAULT_BRIEFING_INSTRUCTIONS;
    renderBriefingInstructionsState();
  }

  const PANES = ["subscriptions", "ai", "priority", "data"];
  const HASH_PANES = {
    "": "subscriptions",
    "#subscriptions": "subscriptions",
    "#subscriptions-heading": "subscriptions",
    "#saved-heading": "subscriptions",
    "#current-page": "subscriptions",
    "#ai": "ai",
    "#summaries": "ai",
    "#summaries-heading": "ai",
    "#briefing-style": "ai",
    "#briefing-heading": "ai",
    "#priority": "priority",
    "#priority-rules": "priority",
    "#priority-rules-heading": "priority",
    "#data": "data",
    "#data-heading": "data"
  };

  function applyRoute() {
    const pane = popup ? "subscriptions" : (HASH_PANES[location.hash.toLowerCase()] || "subscriptions");
    for (const name of PANES) {
      const section = byId(`pane-${name}`);
      if (section) section.hidden = name !== pane;
    }
    for (const link of document.querySelectorAll(".rail-link")) {
      const active = link.dataset.pane === pane;
      link.classList.toggle("is-active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (pane === "ai" && location.hash.toLowerCase() === "#briefing-style") {
      const details = byId("briefing-style");
      if (details) {
        details.open = true;
        details.scrollIntoView({ block: "start" });
      }
    }
  }

  function setProviderStatus(state, text) {
    const dot = byId("provider-status-dot");
    if (dot) dot.dataset.state = state;
    const label = byId("provider-status-text");
    if (label) label.textContent = text;
    const refresh = byId("refresh-provider-status");
    if (refresh) refresh.disabled = summaryBusy || !summaryLoaded || state === "checking";
  }

  function renderProviderStatus() {
    if (!summaryLoaded) {
      setProviderStatus("checking", "Checking provider...");
      return;
    }
    if (!summarySettings.model) {
      setProviderStatus("off", "Not connected — choose a provider and connect.");
      return;
    }
    const provider = summary.providerForModel(summarySettings.model);
    setProviderStatus("configured",
      `Configured — ${summary.serverLabelForProvider(provider)} · ${modelDisplayName(summarySettings.model)}`);
  }

  byId("refresh-provider-status")?.addEventListener("click", async () => {
    if (!summarySettings.model) {
      renderProviderStatus();
      return;
    }
    const provider = summary.providerForModel(summarySettings.model);
    const isCloud = summary.isCloudProvider ? summary.isCloudProvider(provider) : false;
    setProviderStatus("checking", "Testing connection...");
    try {
      await ensureProviderPermission(provider);
      const apiKey = isCloud ? (providerCredentials[provider] || "").trim() : "";
      const models = await summaryClient.request(
        isCloud ? { type: "models", provider, apiKey } : { type: "models", provider },
        { signal: summaryController.signal }
      );
      const known = Array.isArray(models) && models.some((model) => model.id === summarySettings.model);
      setProviderStatus("connected", known ?
        `Connected — ${summary.serverLabelForProvider(provider)} · ${modelDisplayName(summarySettings.model)}` :
        `Reachable, but ${modelDisplayName(summarySettings.model)} is not in its model list.`);
    } catch (error) {
      if (!summaryController.signal.aborted) {
        setProviderStatus("error", `Error — ${core.cleanText(error.message, 200)}`);
      }
    }
  });

  async function loadSummarySettings() {
    const version = ++summaryLoadVersion;
    try {
      const [saved, creds] = await Promise.all([
        store.getSummarySettings(),
        store.getProviderCredentials ? store.getProviderCredentials() : Promise.resolve({})
      ]);
      if (version !== summaryLoadVersion) return;
      summarySettings = saved;
      providerCredentials = creds || {};
      summaryLoaded = true;
      if (!summaryDirty) {
        if (saved.model) byId("summary-server").value = summary.providerForModel(saved.model);
        modelOptions(saved.model);
        if (saved.manualOnly) byId("summary-manual-only").checked = true;
        else if (saved.automatic) byId("summary-automatic").checked = true;
        else byId("summary-ondemand").checked = true;
        if (byId("summary-thinking")) {
          byId("summary-thinking").value = summary.THINKING_MODES?.includes(saved.thinkingMode) ? saved.thinkingMode : "off";
        }
        if (byId("briefing-override-toggle")) {
          byId("briefing-override-toggle").checked = Boolean(saved.briefingModel);
        }
        if (byId("briefing-server")) {
          byId("briefing-server").value = saved.briefingModel ? summary.providerForModel(saved.briefingModel) : "";
          briefingModelOptions(saved.briefingModel || "");
        }
        setBriefingInstructions(saved.briefingInstructions);
      }
      summaryControls();
      renderProviderStatus();
    } catch (error) {
      if (version !== summaryLoadVersion) return;
      summaryLoaded = false;
      summaryError(error);
      summaryControls();
    }
  }

  byId("summary-api-key")?.addEventListener("input", () => {
    byId("summary-api-key").dataset.edited = "true";
    summaryDirty = true;
    clearSummaryError();
  });

  byId("briefing-api-key")?.addEventListener("input", () => {
    byId("briefing-api-key").dataset.edited = "true";
    summaryDirty = true;
    clearSummaryError();
  });

  byId("briefing-override-toggle")?.addEventListener("change", () => {
    if (!byId("briefing-override-toggle").checked) {
      if (byId("briefing-server")) byId("briefing-server").value = "";
      briefingModelList = null;
      briefingModelOptions("");
    }
    summaryDirty = true;
    clearSummaryError();
    updateProviderInputs();
    summaryControls();
  });

  byId("connect-models").addEventListener("click", async () => {
    clearSummaryError();
    summaryBusy = true;
    summaryControls();
    const provider = byId("summary-server").value;
    const isCloud = summary.isCloudProvider ? summary.isCloudProvider(provider) : false;
    byId("summary-status").textContent = isCloud ?
      `Connecting to ${summary.serverLabelForProvider(provider)}...` :
      "Checking installed models on this Mac...";
    try {
      await ensureProviderPermission(provider);
      let apiKey = "";
      if (isCloud) {
        apiKey = (byId("summary-api-key")?.value || providerCredentials[provider] || "").trim();
        if (store.saveProviderCredential && apiKey) {
          providerCredentials = await store.saveProviderCredential(provider, apiKey);
        }
      }
      modelList = await summaryClient.request(
        isCloud ? { type: "models", provider, apiKey } : { type: "models", provider },
        { signal: summaryController.signal }
      );
      const selected = byId("summary-model").value || summary.recommendedModel(modelList);
      modelOptions(selected);
      byId("summary-status").textContent = modelList.length ?
        "Connected. Choose a model and save your settings." :
        "The server is running, but no supported local text models are installed. Install one in that app, then connect again.";
      summaryDirty = true;
    } catch (error) {
      if (!summaryController.signal.aborted) summaryError(error);
    } finally {
      summaryBusy = false;
      summaryControls();
    }
  });

  byId("connect-briefing-models")?.addEventListener("click", async () => {
    clearSummaryError();
    summaryBusy = true;
    summaryControls();
    const provider = byId("briefing-server").value;
    const isCloud = summary.isCloudProvider ? summary.isCloudProvider(provider) : false;
    byId("summary-status").textContent = isCloud ?
      `Connecting Today briefing to ${summary.serverLabelForProvider(provider)}...` :
      "Checking installed models for Today briefing...";
    try {
      await ensureProviderPermission(provider);
      let apiKey = "";
      if (isCloud) {
        const usePrimaryKey = provider === byId("summary-server").value;
        apiKey = ((usePrimaryKey ? byId("summary-api-key")?.value : byId("briefing-api-key")?.value) ||
          providerCredentials[provider] || "").trim();
        if (store.saveProviderCredential && apiKey) {
          providerCredentials = await store.saveProviderCredential(provider, apiKey);
        }
      }
      briefingModelList = await summaryClient.request(
        isCloud ? { type: "models", provider, apiKey } : { type: "models", provider },
        { signal: summaryController.signal }
      );
      const selected = byId("briefing-model").value || summary.recommendedModel(briefingModelList);
      briefingModelOptions(selected);
      byId("summary-status").textContent = briefingModelList.length ?
        "Connected Today briefing provider. Choose a model and save your settings." :
        "No eligible models were found on the selected Today briefing provider.";
      summaryDirty = true;
    } catch (error) {
      if (!summaryController.signal.aborted) summaryError(error);
    } finally {
      summaryBusy = false;
      summaryControls();
    }
  });

  byId("summary-server").addEventListener("change", () => {
    modelList = null;
    summaryDirty = true;
    modelOptions("");
    clearSummaryError();
    const isCloud = summary.isCloudProvider ? summary.isCloudProvider(byId("summary-server").value) : false;
    if (isCloud && byId("summary-automatic")?.checked && byId("summary-ondemand")) {
      byId("summary-ondemand").checked = true;
    }
    byId("summary-status").textContent = isCloud ?
      "Enter your token and connect to list models on the selected cloud provider." :
      "Connect to list models on the selected local server.";
  });

  byId("briefing-server")?.addEventListener("change", () => {
    briefingModelList = null;
    summaryDirty = true;
    briefingModelOptions("");
    clearSummaryError();
    summaryControls();
  });

  byId("reset-briefing-instructions")?.addEventListener("click", () => {
    setBriefingInstructions("");
    summaryDirty = true;
    clearSummaryError();
    summaryControls();
    byId("briefing-instructions").focus();
  });

  byId("summary-form").addEventListener("input", () => {
    summaryDirty = true;
    clearSummaryError();
    summaryControls();
  });
  byId("summary-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearSummaryError();
    summaryBusy = true;
    summaryControls();
    try {
      const model = byId("summary-model").value;
      if (!model || (modelList && !modelList.some((entry) => entry.id === model))) {
        throw new Error("Connect to your provider and choose an available model before saving.");
      }
      const provider = summary.providerForModel(model);
      const allowedProviders = summary.ALL_PROVIDERS || ["ollama", "lmstudio", "mlx", "splash", "copilot", "openai", "anthropic", "gemini"];
      if (!allowedProviders.includes(provider)) {
        throw new Error("Unsupported provider. Choose Splash, Ollama, LM Studio, MLX, GitHub Copilot, OpenAI, Anthropic, or Gemini.");
      }
      if (summary.isCloudProvider?.(provider) && store.saveProviderCredential) {
        const key = (byId("summary-api-key")?.value || providerCredentials[provider] || "").trim();
        if (!key) throw new Error(`Enter an API token for ${summary.serverLabelForProvider(provider)} before saving.`);
        providerCredentials = await store.saveProviderCredential(provider, key);
      }
      const overrideOn = Boolean(byId("briefing-override-toggle")?.checked);
      const briefingProvider = overrideOn ? (byId("briefing-server")?.value || "") : "";
      const briefingModel = overrideOn ? (byId("briefing-model")?.value || "") : "";
      const thinking = byId("summary-thinking")?.value || "off";
      if (briefingProvider && (!briefingModel || (briefingModelList && !briefingModelList.some((entry) => entry.id === briefingModel)))) {
        throw new Error("Connect your Today briefing provider and choose a model, or select 'Same as row summaries model'.");
      }
      if (briefingModel && summary.isCloudProvider?.(summary.providerForModel(briefingModel)) && store.saveProviderCredential) {
        const bProv = summary.providerForModel(briefingModel);
        const key = ((bProv === provider ? byId("summary-api-key")?.value : byId("briefing-api-key")?.value) ||
          providerCredentials[bProv] || "").trim();
        if (!key) throw new Error(`Enter an API token for ${summary.serverLabelForProvider(bProv)} before saving.`);
        providerCredentials = await store.saveProviderCredential(bProv, key);
      }
      const manualOnly = Boolean(byId("summary-manual-only")?.checked);
      summarySettings = await store.saveSummarySettings({
        model,
        automatic: manualOnly ? false : byId("summary-automatic").checked,
        ...(briefingModel ? { briefingModel } : {}),
        ...(manualOnly ? { manualOnly: true } : {}),
        ...(thinking !== "off" ? { thinkingMode: thinking } : {}),
        briefingInstructions: briefingInstructionsValue()
      });
      setBriefingInstructions(summarySettings.briefingInstructions);
      summaryDirty = false;
      byId("summary-status").textContent = summarySettings.automatic ?
        "Saved. Linked comments will be summarized when you open a notifications view." :
        summarySettings.manualOnly ?
        "Saved. Per-row only is on (bulk Summarize comments is disabled)." :
        "Saved. Use Summarize comments in any notifications filter view.";
    } catch (error) {
      summaryError(error);
    } finally {
      summaryBusy = false;
      summaryControls();
    }
  });
  byId("disable-summaries").addEventListener("click", async () => {
    clearSummaryError();
    summaryBusy = true;
    summaryControls();
    try {
      summarySettings = await store.saveSummarySettings({ ...summary.DEFAULT_SETTINGS });
      summaryLoaded = true;
      summaryDirty = false;
      modelOptions("");
      if (byId("briefing-server")) byId("briefing-server").value = "";
      briefingModelOptions("");
      byId("summary-automatic").checked = false;
      if (byId("summary-ondemand")) byId("summary-ondemand").checked = true;
      if (byId("summary-manual-only")) byId("summary-manual-only").checked = false;
      if (byId("summary-thinking")) byId("summary-thinking").value = "off";
      if (byId("briefing-override-toggle")) byId("briefing-override-toggle").checked = false;
      setBriefingInstructions("");
      byId("summary-status").textContent = "Summaries are off. Your subscriptions are unchanged.";
    } catch (error) {
      summaryError(error);
    } finally {
      summaryBusy = false;
      summaryControls();
    }
  });
  byId("ai-clear-summaries")?.addEventListener("click", async () => {
    const trigger = byId("ai-clear-summaries");
    if (!trigger || trigger.disabled) return;
    clearSummaryError();
    byId("summary-status").textContent = "";
    trigger.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: "gns:clear-local-data", kind: "summaries" });
      if (!result?.ok) throw new Error(result?.error || "Generated summaries could not be cleared. Reload the extension and retry.");
      await loadLocalDataCounts();
      byId("summary-status").textContent = "Cleared generated summaries. Return to GitHub Notifications and click Summarize to regenerate.";
    } catch (error) {
      summaryError(error);
    } finally {
      trigger.disabled = false;
    }
  });
  window.addEventListener("pagehide", () => summaryController.abort());

  function localDataError(error) {
    byId("local-data-error").hidden = false;
    byId("local-data-error").textContent = core.cleanText(error.message, 600);
  }

  async function loadLocalDataCounts() {
    const counts = await store.localDataCounts();
    byId("local-data-counts").textContent =
      `${counts.summaries} saved summaries / ${counts.reviews} caught-up markers.`;
    const statSubscriptions = byId("stat-subscriptions");
    if (statSubscriptions) statSubscriptions.textContent = String(items.length);
    const statSummaries = byId("stat-summaries");
    if (statSummaries) statSummaries.textContent = String(counts.summaries);
    const statScan = byId("stat-scan");
    if (statScan) {
      try {
        const all = await chrome.storage.local.get(null);
        let latest = 0;
        for (const [key, value] of Object.entries(all)) {
          if (!key.startsWith(storeApi.SCAN_CACHE_PREFIX) || !value || typeof value !== "object") continue;
          if (typeof value.checkedAt === "number" && value.checkedAt > latest) latest = value.checkedAt;
        }
        if (!latest) {
          statScan.textContent = "Never";
          statScan.title = "No inbox scan is cached yet. Open a notifications view to run the first scan.";
        } else {
          const ageMs = Date.now() - latest;
          const mins = Math.floor(ageMs / 60000);
          statScan.textContent = mins < 1 ? "Just now" :
            mins < 60 ? `${mins} min ago` :
            mins < 60 * 24 ? `${Math.floor(mins / 60)} hr ago` :
            new Date(latest).toLocaleDateString();
          statScan.title = new Date(latest).toLocaleString();
        }
      } catch {
        statScan.textContent = "—";
        statScan.title = "";
      }
    }
  }

  byId("export-json")?.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(items.map((item) => item.url), null, 2) + "\n"], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "github-subscriptions.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    byId("status").textContent = "Exported subscriptions as JSON.";
  });

  byId("import-links")?.addEventListener("click", () => {
    byId("import-file")?.click();
  });

  byId("import-file")?.addEventListener("change", async () => {
    const file = byId("import-file").files?.[0];
    byId("import-file").value = "";
    if (!file) return;
    clearError();
    if (!loaded) {
      showError(new Error("Your saved list is not available. Refresh the extension before importing."));
      return;
    }
    try {
      const text = await file.text();
      const trimmed = text.trim();
      let input = trimmed;
      if (trimmed.startsWith("[")) {
        const parsedJson = JSON.parse(trimmed);
        if (!Array.isArray(parsedJson)) throw new Error("That JSON file is not a list of links.");
        input = parsedJson.filter((entry) => typeof entry === "string").join("\n");
      }
      const parsed = core.parseInput(input);
      if (!parsed.items.length && !parsed.invalid.length) {
        showError(new Error("No GitHub links were found in that file."));
        return;
      }
      if (parsed.invalid.length) {
        showError(new Error(`${parsed.invalid.length} ${parsed.invalid.length === 1 ? "entry was" : "entries were"} skipped: not GitHub item links.`));
      }
      const added = await store.add(parsed.items);
      await load();
      byId("status").textContent = added ? `Imported ${added} ${added === 1 ? "subscription" : "subscriptions"}.` : "Those items are already on your list.";
    } catch (error) {
      showError(error);
    }
  });

  let priorityRulesDirty = false;
  let priorityRulesValue = null;
  const TIER_POINTS = { 1: 30, 2: 22, 3: 15 };

  function pointsToTier(points) {
    if (points >= 28) return 1;
    if (points >= 20) return 2;
    return 3;
  }

  function normalizePriorityRules(value) {
    const contacts = value && typeof value.contacts === "object" && value.contacts ? { ...value.contacts } : {};
    const coreRepos = Array.isArray(value?.coreRepos) ? [...value.coreRepos] : [];
    const adjacentRepos = Array.isArray(value?.adjacentRepos) ? [...value.adjacentRepos] : [];
    const highestPriorityApps = Array.isArray(value?.highestPriorityApps) ? [...value.highestPriorityApps] : [];
    const extra = { ...(value && typeof value === "object" ? value : {}) };
    delete extra.contacts;
    delete extra.coreRepos;
    delete extra.adjacentRepos;
    delete extra.highestPriorityApps;
    return { ...extra, contacts, coreRepos, adjacentRepos, highestPriorityApps };
  }

  function commitPriorityRules() {
    const field = byId("priority-rules-json");
    if (field && !priorityRulesDirty && priorityRulesValue) {
      const hasContent = Object.keys(priorityRulesValue.contacts).length > 0 ||
        priorityRulesValue.coreRepos.length > 0 || priorityRulesValue.adjacentRepos.length > 0 ||
        priorityRulesValue.highestPriorityApps.length > 0;
      field.value = hasContent ? JSON.stringify(priorityRulesValue, null, 2) : "";
    }
  }

  function renderRepoRows(list, repos, kind) {
    if (!list) return;
    list.replaceChildren();
    for (const repo of repos || []) {
      const row = document.createElement("div");
      row.className = "rule-row";
      const name = document.createElement("span");
      name.className = "rule-name";
      name.textContent = repo;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "text-button";
      remove.textContent = "Remove";
      remove.dataset.repo = repo;
      remove.dataset.kind = kind;
      row.append(name, remove);
      list.append(row);
    }
  }

  function renderPriorityRules(rules) {
    priorityRulesValue = normalizePriorityRules(rules);
    const peopleList = byId("key-people-list");
    if (peopleList) {
      peopleList.replaceChildren();
      const logins = Object.keys(priorityRulesValue.contacts).sort((a, b) => a.localeCompare(b));
      for (const login of logins) {
        const entry = priorityRulesValue.contacts[login] || {};
        const points = Number.isFinite(entry.points) ? entry.points : 18;
        const tier = entry.tier >= 1 && entry.tier <= 3 ? entry.tier : pointsToTier(points);
        const row = document.createElement("div");
        row.className = "rule-row";
        const name = document.createElement("span");
        name.className = "rule-name";
        name.textContent = login;
        const select = document.createElement("select");
        select.setAttribute("aria-label", `Priority tier for ${login}`);
        for (const [value, label] of [[1, "Tier 1 · Urgent"], [2, "Tier 2 · High"], [3, "Tier 3 · Normal"]]) {
          select.add(new Option(label, String(value)));
        }
        select.value = String(tier);
        select.dataset.login = login;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "text-button";
        remove.textContent = "Remove";
        remove.dataset.login = login;
        row.append(name, select, remove);
        peopleList.append(row);
      }
    }
    renderRepoRows(byId("core-repos-list"), priorityRulesValue.coreRepos, "core");
    renderRepoRows(byId("adjacent-repos-list"), priorityRulesValue.adjacentRepos, "adjacent");
    const appsList = byId("apps-list");
    if (appsList) {
      appsList.replaceChildren();
      for (const app of priorityRulesValue.highestPriorityApps) {
        const row = document.createElement("div");
        row.className = "rule-row";
        const name = document.createElement("span");
        name.className = "rule-name";
        name.textContent = app;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "text-button";
        remove.textContent = "Remove";
        remove.dataset.app = app;
        row.append(name, remove);
        appsList.append(row);
      }
    }
    commitPriorityRules();
  }

  async function loadPriorityRules() {
    const field = byId("priority-rules-json");
    if (!field || !store.getPriorityRules) return;
    try {
      const [rules, fallback] = await Promise.all([
        store.getPriorityRules(),
        chrome.runtime.sendMessage({ type: "gns:get-local-priority-rules" })
      ]);
      if (!fallback?.ok) throw new Error(fallback?.error || "Could not load local priority rules.");
      const effective = core.resolvePriorityRules(rules, fallback.value);
      if (!priorityRulesDirty) {
        renderPriorityRules(effective);
      }
    } catch (error) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = core.cleanText(error.message, 600);
    }
  }

  byId("priority-rules-json")?.addEventListener("input", () => {
    priorityRulesDirty = true;
    byId("priority-rules-error").hidden = true;
    byId("priority-rules-status").textContent = "";
  });

  byId("add-contact")?.addEventListener("click", () => {
    const input = byId("new-contact-username");
    const login = (input?.value || "").trim().toLowerCase();
    byId("priority-rules-error").hidden = true;
    if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])$/.test(login)) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = "Enter a valid GitHub username (letters, digits, or single hyphens).";
      input?.focus();
      return;
    }
    if (!priorityRulesValue) priorityRulesValue = normalizePriorityRules({});
    if (priorityRulesValue.contacts[login]) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = `${login} is already on the list.`;
      return;
    }
    const tier = Number(byId("new-contact-tier")?.value || 2);
    priorityRulesValue.contacts[login] = {
      points: TIER_POINTS[tier] || 22,
      tier,
      role: `Tier ${tier}`
    };
    priorityRulesDirty = false;
    renderPriorityRules(priorityRulesValue);
    if (input) input.value = "";
    byId("priority-rules-status").textContent = `Added ${login}. Save priority rules to apply it.`;
    input?.focus();
  });

  function addRepoFrom(kind) {
    const isCore = kind === "core";
    const input = byId(isCore ? "new-core-repo" : "new-adjacent-repo");
    const repo = (input?.value || "").trim().toLowerCase();
    byId("priority-rules-error").hidden = true;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = "Enter the repository as owner/name.";
      input?.focus();
      return;
    }
    if (!priorityRulesValue) priorityRulesValue = normalizePriorityRules({});
    const list = isCore ? priorityRulesValue.coreRepos : priorityRulesValue.adjacentRepos;
    if (list.includes(repo)) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = `${repo} is already on the list.`;
      return;
    }
    list.push(repo);
    priorityRulesDirty = false;
    renderPriorityRules(priorityRulesValue);
    if (input) input.value = "";
    byId("priority-rules-status").textContent = `Added ${repo}. Save priority rules to apply it.`;
    input?.focus();
  }

  byId("add-core-repo")?.addEventListener("click", () => addRepoFrom("core"));
  byId("add-adjacent-repo")?.addEventListener("click", () => addRepoFrom("adjacent"));

  byId("add-app")?.addEventListener("click", () => {
    const input = byId("new-app-slug");
    const slug = (input?.value || "").trim().toLowerCase();
    byId("priority-rules-error").hidden = true;
    if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])$/.test(slug)) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = "Enter a valid GitHub App slug (letters, digits, or single hyphens).";
      input?.focus();
      return;
    }
    if (!priorityRulesValue) priorityRulesValue = normalizePriorityRules({});
    if (priorityRulesValue.highestPriorityApps.includes(slug)) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = `${slug} is already on the list.`;
      return;
    }
    priorityRulesValue.highestPriorityApps.push(slug);
    priorityRulesDirty = false;
    renderPriorityRules(priorityRulesValue);
    if (input) input.value = "";
    byId("priority-rules-status").textContent = `Added ${slug}. Save priority rules to apply it.`;
    input?.focus();
  });

  byId("key-people-list")?.addEventListener("change", (event) => {
    const select = event.target.closest("select[data-login]");
    if (!select || !priorityRulesValue) return;
    const login = select.dataset.login;
    const entry = priorityRulesValue.contacts[login];
    if (!entry) return;
    const tier = Number(select.value);
    entry.tier = tier;
    entry.points = TIER_POINTS[tier] || 18;
    if (typeof entry.role === "string") entry.role = `Tier ${tier}`;
    priorityRulesDirty = false;
    renderPriorityRules(priorityRulesValue);
  });

  for (const listId of ["key-people-list", "core-repos-list", "adjacent-repos-list", "apps-list"]) {
    byId(listId)?.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-login], button[data-repo], button[data-app]");
      if (!button || !priorityRulesValue) return;
      if (button.dataset.login) {
        delete priorityRulesValue.contacts[button.dataset.login];
      } else if (button.dataset.app) {
        const index = priorityRulesValue.highestPriorityApps.indexOf(button.dataset.app);
        if (index >= 0) priorityRulesValue.highestPriorityApps.splice(index, 1);
      } else if (button.dataset.repo) {
        const list = button.dataset.kind === "core" ? priorityRulesValue.coreRepos : priorityRulesValue.adjacentRepos;
        const index = list.indexOf(button.dataset.repo);
        if (index >= 0) list.splice(index, 1);
      }
      priorityRulesDirty = false;
      renderPriorityRules(priorityRulesValue);
    });
  }

  byId("priority-rules-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    byId("priority-rules-error").hidden = true;
    byId("priority-rules-status").textContent = "";
    const raw = byId("priority-rules-json").value.trim();
    try {
      const parsed = raw ? JSON.parse(raw) : { contacts: {}, coreRepos: [], adjacentRepos: [] };
      const saved = await store.savePriorityRules(parsed);
      priorityRulesDirty = false;
      renderPriorityRules(saved);
      const contactCount = Object.keys(saved.contacts).length;
      const repoCount = saved.coreRepos.length + saved.adjacentRepos.length;
      byId("priority-rules-status").textContent = saved.highestPriorityApps !== undefined ?
        `Saved ${contactCount} priority contacts, ${repoCount} repositories, and ${saved.highestPriorityApps.length} highest-priority apps.` :
        contactCount || repoCount ?
        `Saved ${contactCount} priority contacts and ${repoCount} repositories.` :
        "Cleared custom priority rules.";
    } catch (error) {
      byId("priority-rules-error").hidden = false;
      byId("priority-rules-error").textContent = core.cleanText(error.message, 600);
    }
  });

  async function runClearLocalData(kind) {
    byId("local-data-error").hidden = true;
    byId("local-data-status").textContent = "";
    try {
      const result = await chrome.runtime.sendMessage({ type: "gns:clear-local-data", kind });
      if (!result?.ok) throw new Error(result?.error || "Local data could not be cleared. Reload the extension and retry.");
      await loadLocalDataCounts();
      byId("local-data-status").textContent = kind === "summaries" ?
        "Saved summaries cleared. Running summaries were stopped; request new ones when ready." :
        "Caught-up state reset. Matching notifications are visible again.";
    } catch (error) {
      localDataError(error);
    }
  }

  for (const [id, kind] of [["clear-summary-cache", "summaries"], ["clear-review-state", "reviews"]]) {
    const trigger = byId(id);
    const confirmButton = byId(`confirm-${id}`);
    const cancelButton = byId(`cancel-${id}`);
    if (!trigger || !confirmButton || !cancelButton) continue;
    const showConfirm = (on) => {
      trigger.hidden = on;
      confirmButton.hidden = !on;
      cancelButton.hidden = !on;
      if (on) confirmButton.focus();
      else trigger.focus();
    };
    trigger.addEventListener("click", () => showConfirm(true));
    cancelButton.addEventListener("click", () => showConfirm(false));
    confirmButton.addEventListener("click", async () => {
      confirmButton.disabled = true;
      await runClearLocalData(kind);
      confirmButton.disabled = false;
      showConfirm(false);
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (storeApi.isSubscriptionChange(changes, area) || storeApi.isDetailsChange(changes, area)) void load().catch(showError);
    if (storeApi.isPriorityRulesChange?.(changes, area)) void loadPriorityRules();
    if (storeApi.isSummaryChange(changes, area)) void loadSummarySettings();
    if (storeApi.isCacheChange(changes, area) || storeApi.isReviewChange(changes, area)) {
      void loadLocalDataCounts().catch(localDataError);
    }
  });
  void load().catch(showError);
  void loadPriorityRules();
  if (byId("briefing-rules")) byId("briefing-rules").textContent = summary.BRIEFING_RULES;
  setBriefingInstructions("");
  window.addEventListener("hashchange", applyRoute);
  applyRoute();
  void loadSummarySettings();
  void readCurrentPage();
  void loadLocalDataCounts().catch(localDataError);
})();
