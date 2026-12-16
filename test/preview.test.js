const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../core.js");
const preview = require("../preview.js");

const target = core.commentTarget("/acme/console/pull/42?notification_referrer_id=demo#issuecomment-123");
const missingDocument = { querySelector: () => null, getElementById: () => null, querySelectorAll: () => [] };
const htmlResponse = () => new Response("<main></main>", { headers: { "content-type": "text/html" } });

test("preview requests use same-origin GET without tracking or redirects", async () => {
  let request;
  const result = await preview.load(target, {
    signal: new AbortController().signal,
    fetchPage: async (url, options) => { request = { url, options }; return htmlResponse(); },
    parse: () => missingDocument
  });
  assert.equal(result, null);
  assert.equal(request.url, "https://github.com/acme/console/pull/42");
  assert.equal(request.options.method, "GET");
  assert.equal(request.options.credentials, "same-origin");
  assert.equal(request.options.referrerPolicy, "no-referrer");
  assert.equal(request.options.redirect, "error");
});

test("invalid preview targets never fetch a page", async () => {
  let fetched = false;
  for (const value of [null, { ...target, url: "https://other.test/" }, { ...target, id: "top" }, { ...target, key: "other/repo#42" }]) {
    await assert.rejects(preview.load(value, {
      signal: new AbortController().signal,
      fetchPage: async () => { fetched = true; return htmlResponse(); }
    }), /supported comment/);
  }
  assert.equal(fetched, false);
});

test("preview errors are explicit rather than successful empty comments", async () => {
  const signal = new AbortController().signal;
  for (const status of [403, 404, 429, 500]) {
    await assert.rejects(preview.load(target, {
      signal,
      fetchPage: async () => new Response("", { status, headers: { "content-type": "text/html" } })
    }), status === 429 ? /rate-limited/ : new RegExp(`HTTP ${status}`));
  }
  await assert.rejects(preview.load(target, { signal, fetchPage: async () => new Response("{}") }), /item page/);
});

test("summary fallback extracts React embeddedData JSON or thread content when exact anchor is absent", async () => {
  const threadTarget = core.summaryTarget("/acme/console/issues/11");
  assert.deepEqual(threadTarget, { id: "thread", url: "https://github.com/acme/console/issues/11", key: "acme/console#11" });
  const reactHtml = `<!doctype html><html><body>
    <script type="application/json" data-target="react-app.embeddedData">${JSON.stringify({
      payload: {
        issue: {
          title: "Tighten release checklist",
          number: 11,
          state: "OPEN",
          author: { login: "maya" },
          createdAt: "2026-09-25T16:00:00Z",
          body: "We need a pre-release verification step."
        },
        comments: [
          {
            databaseId: 999,
            author: { login: "sam" },
            createdAt: "2026-09-25T17:00:00Z",
            body: "@you please confirm the smoke test checklist."
          }
        ]
      }
    })}</script>
  </body></html>`;
  const doc = {
    querySelector: () => null,
    getElementById: () => null,
    querySelectorAll: (selector) => selector.includes("embeddedData") ? [{ textContent: reactHtml.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1] }] : []
  };
  const extracted = await preview.load(threadTarget, {
    signal: new AbortController().signal,
    allowFallback: true,
    fetchPage: async () => new Response(reactHtml, { headers: { "content-type": "text/html" } }),
    parse: () => doc
  });
  assert.equal(extracted.author, "sam");
  assert.match(extracted.text, /pre-release verification step/);
  assert.match(extracted.text, /smoke test checklist/);
});

test("raw markdown drops hidden template comments but keeps quotes and code", () => {
  assert.equal(
    preview.cleanMarkdown("<!-- Describe the bug -->\n> We should drop Safari 15.\n\n\n\nI disagree.\n```\nlog @sam\n```"),
    "> We should drop Safari 15.\n\nI disagree.\n```\nlog @sam\n```"
  );
});

test("readComment reports issue state and the latest timeline event beside the comment", () => {
  const payload = {
    payload: {
      issue: {
        title: "Something broke", number: 5584, state: "CLOSED", stateReason: "not_planned",
        author: { login: "octocat" }, createdAt: "2026-10-01T00:00:00Z",
        body: "Please take a look."
      },
      timelineItems: {
        nodes: [
          {
            __typename: "IssueComment", databaseId: 123, author: { login: "octocat" },
            createdAt: "2026-10-10T00:00:00Z", url: "https://github.com/acme/console/issues/5584#issuecomment-123",
            body: "@gav take a look at this."
          },
          { __typename: "IssueReopenedEvent", actor: { login: "rev" }, createdAt: "2026-11-01T00:00:00Z" },
          {
            __typename: "IssueClosedEvent", actor: { login: "rev" },
            createdAt: "2026-11-29T00:00:00Z", stateReason: "not_planned"
          }
        ]
      }
    }
  };
  const document = {
    querySelector: () => null,
    getElementById: () => null,
    querySelectorAll: (selector) =>
      selector.startsWith("script") ? [{ textContent: JSON.stringify(payload) }] : []
  };
  const issueTarget = core.commentTarget("/acme/console/issues/5584?notification_referrer_id=demo#issuecomment-123");
  const result = preview.readComment(document, issueTarget, { allowFallback: true });
  assert.ok(result, "the embedded comment is extracted");
  assert.match(result.text, /take a look at this/);
  assert.equal(result.state, "closed");
  assert.ok(result.timelineEvent, "the latest structured timeline event is reported");
  assert.equal(result.timelineEvent.event, "closed", "the most recent event wins over an older reopen");
  assert.equal(result.timelineEvent.actor, "rev");
  assert.equal(result.timelineEvent.dateTime, "2026-11-29T00:00:00Z");
  assert.equal(result.timelineEvent.stateReason, "not_planned");

  // End to end: this exact page short-circuits the AI as a state-only closure.
  const deterministic = core.stateOnlyClosureSummary(
    { key: "acme/console#5584", type: "issue", state: "closed" },
    { state: result.state, timelineEvent: result.timelineEvent, dateTime: result.dateTime }
  );
  assert.ok(deterministic, "a stale comment plus a bare closure is a deterministic FYI");
  assert.equal(deterministic.response, "fyi");
  assert.match(deterministic.summary, /@rev closed this issue as not planned/);
});

function createElement(text = "", { matches = [], attributes = {} } = {}) {
  return {
    textContent: text,
    innerText: text,
    getAttribute: (name) => Object.hasOwn(attributes, name) ? attributes[name] : null,
    cloneNode: () => ({
      textContent: text,
      innerText: text,
      querySelectorAll: () => []
    }),
    querySelector: () => null,
    querySelectorAll: () => [],
    matches: (selector) => matches.includes(selector)
  };
}

test("SAML/org SSO gate HTML throws a sign-in/SSO error instead of returning modal text", async () => {
  const mainNode = createElement("Single sign-on to acme. Authenticate your account to view this organization.");
  const ssoForm = createElement("Continue", { attributes: { action: "/orgs/acme/sso" } });
  const doc = {
    title: "Single sign-on · GitHub",
    getElementById: () => null,
    querySelector: (selector) => {
      if (selector.includes("form[action*='/sso']")) return ssoForm;
      if (selector === "main, [role='main']") return mainNode;
      return null;
    },
    querySelectorAll: () => []
  };
  await assert.rejects(preview.load(target, {
    signal: new AbortController().signal,
    allowFallback: true,
    fetchPage: async () => new Response("<main>Single sign-on</main>", { headers: { "content-type": "text/html" } }),
    parse: () => doc
  }), /sign in or complete SSO/i);

  const ssoLinkOnlyDoc = {
    title: "Single sign-on to acme",
    getElementById: () => null,
    querySelector: (selector) => {
      if (selector === "a[href*='/sso?']") return createElement("Single sign-on");
      if (selector === "h1") return createElement("Single sign-on to acme");
      if (selector === "main, [role='main']") return mainNode;
      return null;
    },
    querySelectorAll: () => []
  };
  assert.throws(
    () => preview.readComment(ssoLinkOnlyDoc, target, { allowFallback: true }),
    /sign in or complete SSO/i
  );
});

test("passkey/login modal HTML without a password field throws a sign-in/SSO error", () => {
  const mainNode = createElement("Sign in to GitHub with a passkey to continue.");
  const loginForm = createElement("Sign in with a passkey");
  const doc = {
    title: "Sign in to GitHub · GitHub",
    getElementById: () => null,
    querySelector: (selector) => {
      if (selector.includes("form[action='/login']") || selector.includes(".session-authentication")) return loginForm;
      if (selector === "main, [role='main']") return mainNode;
      return null;
    },
    querySelectorAll: () => []
  };
  assert.throws(
    () => preview.readComment(doc, target, { allowFallback: true }),
    /sign in or complete SSO/i
  );

  const signedOutFallbackDoc = {
    title: "GitHub",
    getElementById: () => null,
    querySelector: (selector) => {
      if (selector === 'meta[name="user-login"]') return createElement("", { attributes: { content: "" } });
      if (selector === "main, [role='main']") return createElement("Sign in to your account to view this repository.");
      return null;
    },
    querySelectorAll: () => []
  };
  assert.throws(
    () => preview.readComment(signedOutFallbackDoc, target, { allowFallback: true }),
    /sign in or complete SSO/i
  );
});

test("legitimate issues discussing SSO or sign-in are not rejected when real comment content exists", () => {
  const payload = {
    payload: {
      issue: {
        title: "Fix SAML single sign-on redirect",
        number: 42,
        state: "OPEN",
        author: { login: "maya" },
        createdAt: "2026-10-01T00:00:00Z",
        body: "Users saw Single sign-on prompts twice when signing in to GitHub."
      },
      comments: [
        {
          databaseId: 123,
          author: { login: "sam" },
          createdAt: "2026-10-02T00:00:00Z",
          body: "Confirmed the SAML SSO redirect fix on staging."
        }
      ]
    }
  };
  const doc = {
    title: "Fix SAML single sign-on redirect · Issue #42",
    getElementById: () => null,
    querySelector: (selector) => {
      if (selector === "h1") return createElement("Fix SAML single sign-on redirect");
      if (selector === "a[href*='/sso?']") return createElement("Authorize SSO");
      return null;
    },
    querySelectorAll: (selector) =>
      selector.startsWith("script") ? [{ textContent: JSON.stringify(payload) }] : []
  };
  const extracted = preview.readComment(doc, target, { allowFallback: true });
  assert.ok(extracted);
  assert.match(extracted.text, /SAML SSO redirect fix/);
});

function commentBodyNode(author, text) {
  const wrapper = {
    querySelector: (selector) => {
      if (selector.includes("a.author")) return { textContent: author };
      return null;
    }
  };
  return {
    textContent: text,
    cloneNode: () => ({ textContent: text, querySelectorAll: () => [] }),
    closest: (selector) => selector.includes(".timeline-comment") ? wrapper : null,
    parentElement: wrapper,
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

test("the anchored DOM summary fallback includes every follow-up reply after the linked comment", () => {
  const replies = [
    ["sam", "First follow-up about the keyboard fix."],
    ["maya", "Second follow-up with more context."],
    ["leo", "Third follow-up with test results."],
    ["zoe", "Fourth follow-up asking about rollout."],
    ["finn", "Latest follow-up confirming the fix works."]
  ];
  const linkedText = "@you, could you review the keyboard fix? Focus now returns to the Save button.";
  const nodes = [
    commentBodyNode("sam", "An older comment from before the notification."),
    commentBodyNode("ada", linkedText),
    ...replies.map(([author, text]) => commentBodyNode(author, text))
  ];
  const linkedBody = nodes[1];
  const anchor = {
    textContent: linkedText,
    cloneNode: () => ({ textContent: linkedText, querySelectorAll: () => [] }),
    matches: (selector) => selector.includes(".timeline-comment"),
    querySelector: (selector) => selector.includes("a.author") ? { textContent: "ada" } : null,
    contains: (node) => node === linkedBody,
    // DOCUMENT_POSITION_PRECEDING is 2 and DOCUMENT_POSITION_FOLLOWING is 4.
    compareDocumentPosition: (node) => nodes.indexOf(node) > nodes.indexOf(linkedBody) ? 4 : 2,
    querySelectorAll: (selector) => selector.startsWith(".js-comment-body") ? [linkedBody] : [],
    parentElement: null
  };
  const doc = {
    title: "",
    getElementById: (id) => id === "issuecomment-123" ? anchor : null,
    querySelector: () => null,
    querySelectorAll: (selector) => selector.startsWith(".js-comment-body") ? nodes : []
  };
  const result = preview.readComment(doc, target, { allowFallback: true });
  assert.match(result.text, /^Linked comment \(@ada\):/);
  assert.match(result.text, /Follow-up reply \(@sam\):/);
  assert.match(result.text, /Follow-up reply \(@maya\):/);
  assert.match(result.text, /Follow-up reply \(@leo\):/);
  assert.match(result.text, /Follow-up reply \(@zoe\):/);
  assert.match(result.text, /Latest reply \(@finn\):/);
  for (const [, text] of replies) assert.ok(result.text.includes(text), `includes ${text}`);
  assert.doesNotMatch(result.text, /older comment from before/);
  assert.equal(result.truncated, false);
  assert.equal(result.author, "ada");

  // The exact preview still returns only the linked comment.
  const exact = preview.readComment(doc, target, {});
  assert.equal(exact.text, linkedText);
  assert.equal(exact.author, "ada");
  assert.doesNotMatch(exact.text, /Follow-up reply|Latest reply/);
});

test("the anchored JSON summary fallback keeps the most recent replies when the thread exceeds the limit", () => {
  const big = (marker) => `${marker} ${"detail. ".repeat(900)}`;
  const payload = {
    payload: {
      comments: [
        { databaseId: 122, author: { login: "sam" }, createdAt: "2026-09-25T16:00:00Z", body: "An older comment." },
        { databaseId: 123, author: { login: "ada" }, createdAt: "2026-09-25T17:00:00Z", body: "@you could you review the keyboard fix?" },
        { databaseId: 124, author: { login: "maya" }, createdAt: "2026-09-25T18:00:00Z", body: big("FIRST-FOLLOWUP") },
        { databaseId: 125, author: { login: "leo" }, createdAt: "2026-09-25T19:00:00Z", body: big("SECOND-FOLLOWUP") },
        { databaseId: 126, author: { login: "zoe" }, createdAt: "2026-09-25T20:00:00Z", body: big("LATEST-FOLLOWUP") }
      ]
    }
  };
  const doc = {
    title: "",
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (selector) => selector.startsWith("script") ? [{ textContent: JSON.stringify(payload) }] : []
  };
  const result = preview.readComment(doc, target, { allowFallback: true });
  assert.equal(result.truncated, true);
  assert.match(result.text, /^Linked comment \(@ada\):/);
  assert.match(result.text, /Linked comment \(@ada\):\s*@you could you review the keyboard fix\?/);
  assert.match(result.text, /Latest reply \(@zoe\):\s*LATEST-FOLLOWUP/);
  assert.doesNotMatch(result.text, /FIRST-FOLLOWUP/, "the earliest follow-up is dropped first");
  assert.ok(result.text.length <= 12000);
});

test("the unanchored thread fallback includes more than three comments when they fit", async () => {
  const comments = ["one", "two", "three", "four", "five", "six"].map((word, index) => ({
    databaseId: 130 + index,
    author: { login: `user${index}` },
    createdAt: `2026-09-2${index}T17:00:00Z`,
    body: `The ${word} follow-up comment.`
  }));
  const payload = {
    payload: {
      issue: { title: "Long thread", number: 11, state: "OPEN", author: { login: "maya" }, createdAt: "2026-09-25T16:00:00Z", body: "Opening context." },
      comments
    }
  };
  const threadTarget = core.summaryTarget("/acme/console/issues/11");
  const doc = {
    title: "",
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (selector) => selector.startsWith("script") ? [{ textContent: JSON.stringify(payload) }] : []
  };
  const result = preview.readComment(doc, threadTarget, { allowFallback: true });
  assert.equal(result.truncated, false);
  for (const [index, word] of ["one", "two", "three", "four", "five", "six"].entries()) {
    assert.ok(result.text.includes(`The ${word} follow-up comment.`), `includes comment ${index + 1}`);
  }
  assert.match(result.text, /Latest comment \(@user5\):/);
  assert.equal(result.author, "user5");
});

test("the unanchored thread fallback keeps the opening post and most recent comments past the limit", async () => {
  const huge = (marker) => `${marker} ${"detail. ".repeat(900)}`;
  const payload = {
    payload: {
      issue: { title: "Huge thread", number: 12, state: "OPEN", author: { login: "maya" }, createdAt: "2026-09-25T16:00:00Z", body: huge("OPENING-POST") },
      comments: [
        { databaseId: 140, author: { login: "sam" }, createdAt: "2026-09-25T17:00:00Z", body: huge("OLD-COMMENT") },
        { databaseId: 141, author: { login: "leo" }, createdAt: "2026-09-25T18:00:00Z", body: huge("MIDDLE-COMMENT") },
        { databaseId: 142, author: { login: "zoe" }, createdAt: "2026-09-25T19:00:00Z", body: huge("NEWEST-COMMENT") }
      ]
    }
  };
  const threadTarget = core.summaryTarget("/acme/console/issues/12");
  const doc = {
    title: "",
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (selector) => selector.startsWith("script") ? [{ textContent: JSON.stringify(payload) }] : []
  };
  const result = preview.readComment(doc, threadTarget, { allowFallback: true });
  assert.equal(result.truncated, true);
  assert.match(result.text, /Issue\/PR description \(@maya\):\s*\nOPENING-POST/);
  assert.match(result.text, /Latest comment \(@zoe\):\s*NEWEST-COMMENT/);
  assert.doesNotMatch(result.text, /OLD-COMMENT/, "the oldest comment is dropped first");
  assert.ok(result.text.length <= 12000);
});
