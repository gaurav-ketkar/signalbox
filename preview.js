(function exposePreview(root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.GitHubSubscriptions;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.GitHubSubscriptionPreview = api;
})(globalThis, function createPreviewApi(core) {
  "use strict";

  const BODY_SELECTOR = ".js-comment-body, .comment-body, [data-testid='comment-body'], [data-testid='markdown-body'], .markdown-body, .markdown-body-short";
  // GitHub server-renders comment composers and edit forms with a markdown preview pane that reuses
  // the .comment-body/.markdown-body classes and contains the placeholder "Nothing to preview".
  const COMPOSER_PREVIEW_SELECTOR = ".js-preview-body, .js-preview-panel, .preview-content";
  const PLACEHOLDER_TEXT = /^(?:nothing to preview|loading preview(?:…|\.{3})?)$/i;
  const AUTH_WALL_ERROR = "GitHub is asking you to sign in or complete SSO. Open the item, sign in, then retry.";
  const AUTH_WALL_SELECTOR = [
    "form[action='/session']",
    "form[action='/login']",
    "#login_field",
    ".auth-form",
    ".session-authentication",
    "[data-testid='login-form']",
    "form[action*='/sso']",
    "form[action*='/saml']",
    ".org-sso-panel",
    ".org-sso",
    "[data-sso-modal]"
  ].join(", ");
  const AUTH_TITLE_OR_HEADING_RE = /\b(?:single sign-on|sign in to github|sign in to your account|authenticate your account)\b/i;
  const AUTH_MAIN_TEXT_RE = /\b(?:single sign-on|sign in to github|sign in to your account|continue with sso|sign in with passkey|sign in to view|authenticate to view|verify your identity)\b/i;
  const LIMIT = 12000;

  function hasExplicitAuthWall(document) {
    return Boolean(document?.querySelector?.(AUTH_WALL_SELECTOR));
  }

  // Called when no real discussion or comment content is present so legitimate
  // threads that merely discuss sign-in or SSO are never rejected.
  function isAuthWall(document, mainText = "") {
    if (hasExplicitAuthWall(document)) return true;
    if (document?.querySelector?.("a[href*='/sso?']")) return true;
    const titleText = typeof document?.title === "string" && document.title ?
      document.title : (document?.querySelector?.("title")?.textContent || "");
    const headingText = document?.querySelector?.("h1")?.textContent || "";
    if (AUTH_TITLE_OR_HEADING_RE.test(titleText) || AUTH_TITLE_OR_HEADING_RE.test(headingText)) return true;
    const text = mainText || document?.querySelector?.("main, [role='main']")?.textContent || "";
    if (text && AUTH_MAIN_TEXT_RE.test(text)) return true;
    const userLoginMeta = document?.querySelector?.("meta[name='user-login']");
    if (userLoginMeta && !(userLoginMeta.getAttribute?.("content") || "").trim() &&
        /\b(?:sign in|log in|single sign-on|sso|passkey)\b/i.test(`${titleText}\n${headingText}\n${text}`)) {
      return true;
    }
    return false;
  }

  function assertSignedInPage(document) {
    if (hasExplicitAuthWall(document)) {
      throw new Error(AUTH_WALL_ERROR);
    }
  }

  function isComposerPreview(node) {
    return Boolean(node.closest?.(COMPOSER_PREVIEW_SELECTOR));
  }

  function contentBodies(nodes) {
    const candidates = nodes.filter((node) => !isComposerPreview(node));
    return candidates.filter((node) => !candidates.some((other) => other !== node && other.contains(node)));
  }

  function quoteLines(text, onlyUnmarked = false) {
    const lines = text.replace(/^\s*\n|\s+$/g, "").split("\n").map((line) => line.trim());
    return lines.map((line) => !line ? ">" : onlyUnmarked && line.startsWith(">") ? line : `> ${line}`).join("\n");
  }

  // Keep the markdown cues the model needs to tell the author's words from quotes, code, and retractions.
  function cleanBodyNode(node) {
    const body = node.cloneNode(true);
    body.querySelectorAll("input[type='checkbox']").forEach((child) => child.replaceWith(child.checked || child.hasAttribute("checked") ? "[x]" : "[ ]"));
    body.querySelectorAll(`script, style, template, noscript, iframe, object, form, button, input, svg, .email-hidden-toggle, .email-signature-reply, ${COMPOSER_PREVIEW_SELECTOR}`).forEach((child) => child.remove());
    body.querySelectorAll("pre").forEach((child) => child.replaceWith(`\n\`\`\`\n${(child.textContent || "").replace(/\s+$/, "")}\n\`\`\`\n`));
    body.querySelectorAll("code").forEach((child) => child.replaceWith(`\`${child.textContent || ""}\``));
    body.querySelectorAll("del, s, strike").forEach((child) => child.replaceWith(`~~${child.textContent || ""}~~`));
    body.querySelectorAll("details > summary").forEach((child) => child.prepend("Collapsed section: "));
    body.querySelectorAll("br").forEach((child) => child.replaceWith("\n"));
    body.querySelectorAll("p, div, blockquote, li, h1, h2, h3, h4, h5, h6, tr, summary").forEach((child) => child.append("\n"));
    body.querySelectorAll("img").forEach((child) => child.replaceWith(child.alt ? `[Image: ${child.alt}]` : "[Image]"));
    // Innermost quotes first, so a quote inside a quote becomes "> > ".
    [...body.querySelectorAll("blockquote, .email-quoted-reply")].reverse().forEach((child) => {
      child.replaceWith(`\n${quoteLines(child.textContent || "", !child.matches("blockquote"))}\n\n`);
    });
    const text = (body.textContent || "").replace(/\r\n?/g, "\n").replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n").trim();
    return PLACEHOLDER_TEXT.test(text) ? "" : text;
  }

  // Raw markdown keeps quotes and fences already; hidden template comments are not part of what people see.
  function cleanMarkdown(text) {
    return text.replace(/<!--[\s\S]*?-->/g, "").replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n").trim();
  }

  function cleanHtmlFragment(html, document) {
    if (typeof html !== "string" || !html.trim()) return "";
    const wrapper = (document || globalThis.document)?.createElement?.("div");
    if (!wrapper) return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    wrapper.innerHTML = html;
    return cleanBodyNode(wrapper);
  }

  function extractEmbeddedEntries(document) {
    const comments = [];
    const descriptions = [];
    const seen = new Set();
    const scripts = typeof document.querySelectorAll === "function" ?
      [...document.querySelectorAll("script[data-target='react-app.embeddedData'], script[data-target='react-partial.embeddedData'], script[type='application/json']")] : [];

    function visit(node) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      const rawText = typeof node.body === "string" && cleanMarkdown(node.body) ? cleanMarkdown(node.body) :
        typeof node.bodyText === "string" && node.bodyText.trim() ? node.bodyText.trim() :
        typeof node.bodyHTML === "string" ? cleanHtmlFragment(node.bodyHTML, document) :
        typeof node.bodyHtml === "string" ? cleanHtmlFragment(node.bodyHtml, document) : "";
      const author = core.cleanText(
        node.author?.login || node.author?.name || node.authorLogin || node.user?.login || "",
        100
      );
      const rawDate = node.createdAt || node.updatedAt || node.publishedAt || "";
      const dateTime = typeof rawDate === "string" && Number.isFinite(Date.parse(rawDate)) ? rawDate : "";
      const dbId = node.databaseId != null ? String(node.databaseId) : "";
      const url = typeof node.url === "string" ? node.url : typeof node.permalink === "string" ? node.permalink : "";
      const isIssueOrPr = typeof node.title === "string" && (typeof node.number === "number" || typeof node.state === "string");

      if (rawText) {
        const signature = `${dbId}|${author}|${dateTime}|${rawText.slice(0, 120)}`;
        if (!seen.has(signature)) {
          seen.add(signature);
          const entry = { dbId, url, text: rawText, author, dateTime, title: typeof node.title === "string" ? node.title : "" };
          if (isIssueOrPr) descriptions.push(entry);
          else comments.push(entry);
        }
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === "object") visit(value);
      }
    }

    for (const script of scripts) {
      const content = script.textContent;
      if (!content || content.length > 5 * 1024 * 1024) continue;
      try {
        visit(JSON.parse(content));
      } catch {
        // Ignore non-JSON or unrelated script blocks.
      }
    }
    return { comments, descriptions };
  }

  const TIMELINE_EVENT_KINDS = new Set(["closed", "merged", "reopened"]);

  function normalizeState(value) {
    const state = String(value || "").trim().toLowerCase();
    if (state === "open" || state === "closed" || state === "merged") return state;
    return "";
  }

  // Extract the issue/PR state and the latest structured timeline event
  // (closed/merged/reopened with actor, timestamp, stateReason) from the
  // page's embedded JSON, falling back to rendered DOM hints.
  function extractStateInfo(document) {
    let state = "";
    let stateReason = "";
    let timelineEvent = null;
    let bestTime = NaN;
    function visit(node) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      const isIssueOrPr = typeof node.title === "string" &&
        (typeof node.number === "number" || typeof node.state === "string");
      if (isIssueOrPr && !state) {
        const normalized = normalizeState(node.state);
        if (normalized) {
          state = normalized;
          if (typeof node.stateReason === "string") stateReason = node.stateReason;
        }
      }
      const rawEvent = typeof node.event === "string" ? node.event.toLowerCase() : "";
      const typename = typeof node.__typename === "string" ? node.__typename : "";
      const eventKind = TIMELINE_EVENT_KINDS.has(rawEvent) ? rawEvent :
        /(?:Issue|PullRequest)(Closed|Merged|Reopened)Event$/.test(typename) ?
          typename.endsWith("ReopenedEvent") ? "reopened" : typename.endsWith("MergedEvent") ? "merged" : "closed" : "";
      if (eventKind) {
        const rawDate = node.createdAt || node.timestamp || "";
        const dateTime = typeof rawDate === "string" && Number.isFinite(Date.parse(rawDate)) ? rawDate : "";
        const time = dateTime ? Date.parse(dateTime) : NaN;
        // Keep the latest structured event; prefer one that carries its own timestamp.
        if (!timelineEvent || (Number.isFinite(time) && (!Number.isFinite(bestTime) || time > bestTime))) {
          timelineEvent = {
            event: eventKind,
            actor: core.cleanText(node.actor?.login || node.author?.login || node.user?.login || "", 100),
            dateTime,
            stateReason: typeof node.stateReason === "string" ? node.stateReason : ""
          };
          bestTime = Number.isFinite(time) ? time : NaN;
        }
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === "object") visit(value);
      }
    }
    if (typeof document.querySelectorAll === "function") {
      const scripts = [...document.querySelectorAll("script[data-target='react-app.embeddedData'], script[data-target='react-partial.embeddedData'], script[type='application/json']")];
      for (const script of scripts) {
        const content = script.textContent;
        if (!content || content.length > 5 * 1024 * 1024) continue;
        try {
          visit(JSON.parse(content));
        } catch {
          // Ignore non-JSON or unrelated script blocks.
        }
      }
    }
    if ((!state || !timelineEvent?.event) && typeof document.querySelectorAll === "function") {
      // Light DOM fallback for pages without embedded JSON.
      if (!state) {
        const stateNode = [...(document.querySelectorAll(".gh-header-state .State, .State") || [])][0];
        const normalized = normalizeState(stateNode?.textContent || "");
        if (normalized) state = normalized;
      }
      if (!timelineEvent?.event) {
        const badge = [...(document.querySelectorAll(".TimelineItem-badge .octicon-issue-closed, .TimelineItem-badge .octicon-git-merge, .TimelineItem-badge .octicon-issue-reopened") || [])].at(-1);
        if (badge) {
          const event = badge.matches(".octicon-git-merge") ? "merged" :
            badge.matches(".octicon-issue-reopened") ? "reopened" : "closed";
          const timeNode = badge.closest?.(".TimelineItem")?.querySelector?.("relative-time[datetime], time[datetime]");
          const rawDate = timeNode?.getAttribute?.("datetime") || "";
          timelineEvent = {
            event,
            actor: core.cleanText(badge.closest?.(".TimelineItem")?.querySelector?.("a.author")?.textContent || "", 100),
            dateTime: Number.isFinite(Date.parse(rawDate)) ? rawDate : "",
            stateReason: ""
          };
        }
      }
    }
    if (timelineEvent?.event && !timelineEvent.stateReason && stateReason) {
      timelineEvent = { ...timelineEvent, stateReason };
    }
    return { state, timelineEvent };
  }

  function formatSlice(text) {
    return {
      text: text.slice(0, LIMIT),
      truncated: text.length > LIMIT
    };
  }

  function authorTag(entry) {
    return entry?.author ? ` (@${entry.author.replace(/^@/, "")})` : "";
  }

  // Assemble labeled thread sections into a single text block. When the whole
  // thread exceeds LIMIT, keep the first (linked/opening) section plus the most
  // recent sections that still fit, and report truncation.
  function assembleBounded(sections) {
    const render = (list) => list.map((section) => `${section.label}${section.author}:\n${section.text}`).join("\n\n");
    const full = render(sections);
    if (sections.length <= 1 || full.length <= LIMIT) {
      return { text: full.slice(0, LIMIT), truncated: full.length > LIMIT };
    }
    // Cap the opening section so the assembled text always fits within LIMIT,
    // even when the linked or opening comment alone exceeds it.
    const kept = [{ ...sections[0], text: sections[0].text.slice(0, LIMIT) }];
    let used = kept[0].label.length + kept[0].author.length + kept[0].text.length;
    for (let i = sections.length - 1; i >= 1; i--) {
      const section = sections[i];
      const cost = 4 + section.label.length + section.author.length + section.text.length;
      if (used + cost > LIMIT) break;
      kept.splice(1, 0, section);
      used += cost;
    }
    const text = render(kept);
    return { text: text.length > LIMIT ? text.slice(0, LIMIT) : text, truncated: true };
  }

  // The linked comment plus every follow-up reply posted after it, newest last.
  function assembleThread(linked, followUps) {
    const sections = [{ label: "Linked comment", author: authorTag(linked), text: linked.text }];
    followUps.forEach((entry, index) => {
      sections.push({
        label: index === followUps.length - 1 ? "Latest reply" : "Follow-up reply",
        author: authorTag(entry),
        text: entry.text
      });
    });
    return assembleBounded(sections);
  }

  // Parse one rendered comment body into { text, author, dateTime, node }.
  function parseCommentBody(bodyNode) {
    const text = cleanBodyNode(bodyNode);
    if (!text) return null;
    // Prefer a real comment container; the body itself is often a div, so generic matches start at its parent.
    const wrapper = bodyNode.closest?.(".timeline-comment, .react-issue-comment, .js-timeline-item") ||
      bodyNode.parentElement?.closest?.(".border-top, .Box, article, section, div") || bodyNode.parentElement;
    const authorNode = wrapper?.querySelector?.("a.author, [data-testid='comment-header'] a[data-testid='avatar-link'], [data-testid='comment-author'], .author, span.text-bold");
    const timeNode = wrapper?.querySelector?.("relative-time[datetime], time[datetime]");
    const rawDate = timeNode?.getAttribute?.("datetime") || "";
    return {
      text,
      author: core.cleanText(authorNode?.textContent || authorNode?.getAttribute?.("aria-label"), 100),
      dateTime: Number.isFinite(Date.parse(rawDate)) ? rawDate : "",
      node: bodyNode
    };
  }

  // Comments rendered after the anchored comment, in page order, so the summary
  // fallback can include replies that arrived after the notification.
  function laterCommentEntries(document, anchor) {
    if (typeof document.querySelectorAll !== "function" ||
        typeof anchor?.compareDocumentPosition !== "function") return [];
    const entries = [];
    const seen = new Set();
    for (const bodyNode of contentBodies([...document.querySelectorAll(BODY_SELECTOR)])) {
      // Skip the linked comment's own body; it is reported separately.
      if (anchor.contains?.(bodyNode)) continue;
      const entry = parseCommentBody(bodyNode);
      if (!entry) continue;
      // 4 is DOCUMENT_POSITION_FOLLOWING: the body comes after the anchor in the page.
      if (!(anchor.compareDocumentPosition(entry.node) & 4)) continue;
      if (seen.has(entry.text)) continue;
      seen.add(entry.text);
      entries.push(entry);
    }
    return entries;
  }

  function readFallbackContent(document, target) {
    assertSignedInPage(document);
    const targetDigits = /(\d+)$/.exec(target?.id || "")?.[1] || "";
    const { comments, descriptions } = extractEmbeddedEntries(document);
    if (targetDigits) {
      const exact = comments.find((entry) =>
        entry.dbId === targetDigits ||
        (entry.url && entry.url.endsWith(`#${target.id}`)) ||
        (entry.url && entry.url.endsWith(`-${targetDigits}`))
      );
      if (exact) {
        // Replies posted after the linked comment belong in the summary so the
        // model can see whether someone already answered the question.
        const followUps = comments.slice(comments.indexOf(exact) + 1);
        if (!followUps.length) {
          return {
            ...formatSlice(exact.text),
            author: exact.author,
            dateTime: exact.dateTime
          };
        }
        const assembled = assembleThread(exact, followUps);
        return {
          text: assembled.text,
          truncated: assembled.truncated,
          author: exact.author,
          dateTime: exact.dateTime
        };
      }
    }

    if (descriptions.length || comments.length) {
      const opening = descriptions[0];
      const tail = comments.filter((entry) => !opening || entry.text !== opening.text);
      const sections = [];
      if (opening) {
        sections.push({ label: "Issue/PR description", author: authorTag(opening), text: opening.text.slice(0, 3500) });
      }
      tail.forEach((entry, index) => {
        const isLast = index === tail.length - 1;
        sections.push({
          label: isLast ? "Latest comment" : "Earlier comment",
          author: authorTag(entry),
          text: entry.text.slice(0, 3000)
        });
      });
      const chosen = tail.at(-1) || opening;
      const assembled = assembleBounded(sections);
      return {
        text: assembled.text || chosen.text,
        truncated: assembled.truncated,
        author: chosen.author || opening?.author || "",
        dateTime: chosen.dateTime || opening?.dateTime || ""
      };
    }

    if (typeof document.querySelectorAll !== "function") return null;
    const topBodies = contentBodies([...document.querySelectorAll(BODY_SELECTOR)]);
    const parsedBodies = [];
    for (const bodyNode of topBodies) {
      const entry = parseCommentBody(bodyNode);
      if (entry) parsedBodies.push(entry);
    }
    if (parsedBodies.length) {
      const first = parsedBodies[0];
      const tail = parsedBodies.slice(1).filter((entry) => entry.text !== first.text);
      const sections = [{
        label: "Opening post",
        author: authorTag(first),
        text: first.text.slice(0, 3500)
      }];
      tail.forEach((entry, index) => {
        sections.push({
          label: index === tail.length - 1 ? "Latest update" : "Earlier comment",
          author: authorTag(entry),
          text: entry.text.slice(0, 3000)
        });
      });
      const last = parsedBodies.at(-1);
      if (sections.length === 1) {
        return {
          ...formatSlice(last.text),
          author: last.author || first.author,
          dateTime: last.dateTime || first.dateTime
        };
      }
      const assembled = assembleBounded(sections);
      return {
        text: assembled.text,
        truncated: assembled.truncated,
        author: last.author || first.author,
        dateTime: last.dateTime || first.dateTime
      };
    }

    const mainNode = document.querySelector?.("main, [role='main']");
    if (isAuthWall(document, mainNode?.textContent || "")) {
      throw new Error(AUTH_WALL_ERROR);
    }
    if (mainNode) {
      const clone = mainNode.cloneNode(true);
      clone.querySelectorAll?.(".gh-header, h1, nav, header").forEach((node) => node.remove());
      const mainText = cleanBodyNode(clone) || cleanBodyNode(mainNode);
      if (mainText) {
        if (isAuthWall(document, mainText)) {
          throw new Error(AUTH_WALL_ERROR);
        }
        const authorNode = mainNode.querySelector?.("a.author, [data-testid='comment-author'], .author");
        const timeNode = mainNode.querySelector?.("relative-time[datetime], time[datetime]");
        const rawDate = timeNode?.getAttribute?.("datetime") || "";
        return {
          ...formatSlice(mainText),
          author: core.cleanText(authorNode?.textContent || authorNode?.getAttribute?.("aria-label"), 100),
          dateTime: Number.isFinite(Date.parse(rawDate)) ? rawDate : ""
        };
      }
    }
    return null;
  }

  function readComment(document, target, { allowFallback = false } = {}) {
    assertSignedInPage(document);
    const stateInfo = extractStateInfo(document);
    const anchor = target?.id && target.id !== "thread" ? (
      document.getElementById(target.id) ||
      [...document.querySelectorAll("a[name]")].find((node) => node.getAttribute("name") === target.id)
    ) : null;
    if (anchor) {
      let container = anchor;
      for (let depth = 0; container && depth < 6; depth++, container = container.parentElement) {
        if (container.matches("body, main, [role='main'], .js-discussion, .js-discussion-timeline")) break;
        const bodies = contentBodies(container.matches(BODY_SELECTOR) ? [container] : [...container.querySelectorAll(BODY_SELECTOR)]);
        if (bodies.length > 1) {
          if (!allowFallback) return null;
          break;
        }
        if (!bodies.length) continue;
        const text = cleanBodyNode(bodies[0]);
        if (!text) break;
        const author = container.querySelector("a.author, [data-testid='comment-header'] a[data-testid='avatar-link'], [data-testid='comment-author']");
        const time = container.querySelector("relative-time[datetime], time[datetime]");
        const dateTime = time?.getAttribute("datetime") || "";
        const linked = {
          ...formatSlice(text),
          author: core.cleanText(author?.textContent || author?.getAttribute("aria-label"), 100),
          dateTime: Number.isFinite(Date.parse(dateTime)) ? dateTime : "",
          ...stateInfo
        };
        if (!allowFallback) return linked;
        // The summary fallback also needs replies posted after the linked
        // comment so the model can see whether the thread moved on.
        const followUps = laterCommentEntries(document, anchor);
        if (!followUps.length) return linked;
        const assembled = assembleThread({ text: linked.text, author: linked.author }, followUps);
        return {
          text: assembled.text,
          truncated: assembled.truncated,
          author: linked.author,
          dateTime: linked.dateTime,
          ...stateInfo
        };
      }
    }
    if (!allowFallback) {
      const { comments, descriptions } = extractEmbeddedEntries(document);
      const hasBodies = typeof document.querySelectorAll === "function" &&
        contentBodies([...document.querySelectorAll(BODY_SELECTOR)]).some((node) => cleanBodyNode(node));
      if (!comments.length && !descriptions.length && !hasBodies && isAuthWall(document)) {
        throw new Error(AUTH_WALL_ERROR);
      }
      return null;
    }
    const fallback = readFallbackContent(document, target);
    return fallback ? { ...fallback, ...stateInfo } : fallback;
  }

  async function load(target, { signal, fetchPage = fetch, parse = (html) => new DOMParser().parseFromString(html, "text/html"), allowFallback = false } = {}) {
    const item = core.parseItem(target?.url);
    const checkTarget = allowFallback ? (core.summaryTarget || core.commentTarget) : core.commentTarget;
    if (!item || item.url !== target.url || item.key !== target.key ||
        checkTarget(`${target.url}#${target.id}`)?.id !== target.id) {
      throw new Error("This notification does not have a supported comment link.");
    }
    const response = await fetchPage(target.url, {
      method: "GET",
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
      headers: { Accept: "text/html" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
    });
    if (!response.ok) {
      throw new Error(response.status === 429 ? "GitHub rate-limited this preview. Wait a minute, then retry." :
        `GitHub could not load the linked comment (HTTP ${response.status}). Open the item or retry.`);
    }
    if (!response.headers.get("content-type")?.includes("text/html")) {
      throw new Error("GitHub did not return an item page. Open the item or retry the preview.");
    }
    const html = await response.text();
    signal.throwIfAborted();
    return readComment(parse(html), target, { allowFallback });
  }

  return { readComment, load, cleanMarkdown, isAuthWall, assertSignedInPage };
});
