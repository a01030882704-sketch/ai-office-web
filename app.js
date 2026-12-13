/* 깡스건푸드 AI 비서실 — 프론트엔드.
   공개 저장소에 올라가므로 비밀값을 절대 담지 않는다. 세션 토큰은
   sessionStorage(이 탭 한정)에만 두고, 새로 고치면 사라진다. */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");

  var SESSION_KEY = "aiOfficeSession";
  var EMAIL_KEY = "aiOfficeEmail";
  var MODE_KEY = "aiOfficeRoomMode";
  var TURNS_KEY = "aiOfficeMeetingTurns";

  var DESK_POLL_MS = 25000;
  var ROOM_POLL_MS = 28000;
  var REQUEST_TIMEOUT_MS = 15000;

  var PERSON = {
    me: { name: "나 (대표님)", avatar: "대표" },
    pickle: { name: "피클 AI", avatar: "피클" },
    muse: { name: "메타 뮤즈", avatar: "뮤즈" },
  };

  var state = {
    session: null,
    email: "",
    tab: "desk",
    deskItems: [],
    roomItems: [],
    roomMode: "single",
    meetingTurns: 4,
    hiddenIds: new Set(),
    ackInFlight: new Set(),
    sendingDesk: false,
    sendingRoom: false,
    timers: {},
    toastTimer: null,
    googleReady: false,
  };

  // ---------------------------------------------------------------- utils
  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function hide(node, hidden) {
    if (!node) return;
    node.classList.toggle("hidden", !!hidden);
  }

  function timeOf(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function sortKey(item) {
    return String(item.created_at || "") + "|" + String(item.id || "");
  }

  function compareItems(a, b) {
    var ka = sortKey(a);
    var kb = sortKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  }

  function mergeItems(current, incoming) {
    var map = new Map();
    current.forEach(function (item) {
      map.set(item.id, item);
    });
    (incoming || []).forEach(function (item) {
      if (item && item.id) map.set(item.id, item);
    });
    return Array.from(map.values()).sort(compareItems);
  }

  function toast(message, kind) {
    var node = $("#toast");
    if (!node) return;
    node.textContent = message;
    node.className = "toast" + (kind === "error" ? " error" : "");
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      node.classList.add("hidden");
    }, 3600);
  }

  function isActive(tab) {
    return state.tab === tab && !document.hidden;
  }

  // ------------------------------------------------------------------ api
  function ApiError(message, status) {
    this.name = "ApiError";
    this.message = message;
    this.status = status || 0;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function api(path, options) {
    options = options || {};
    if (!RELAY) return Promise.reject(new ApiError("RELAY_BASE_URL이 설정되지 않았어요.", 0));
    if (!state.session) return Promise.reject(new ApiError("로그인이 필요해요.", 401));

    var headers = { Accept: "application/json" };
    var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
    headers.Authorization = "Bearer " + state.session;
    if (options.body) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }

    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    if (controller) {
      init.signal = controller.signal;
      window.setTimeout(function () {
        controller.abort();
      }, REQUEST_TIMEOUT_MS);
    }

    return fetch(RELAY + path, init)
      .then(function (response) {
        return response
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            if (response.status === 401) {
              handleUnauthorized("세션이 만료됐어요. 다시 로그인해 주세요.");
              throw new ApiError("세션이 만료됐어요.", 401);
            }
            if (!response.ok) {
              var detail = typeof data.detail === "string" ? data.detail : "요청을 처리하지 못했어요.";
              throw new ApiError(detail + " (" + response.status + ")", response.status);
            }
            return data;
          });
      })
      .catch(function (error) {
        if (error instanceof ApiError) throw error;
        if (error && error.name === "AbortError") {
          throw new ApiError("서버 응답이 느려요. 잠시 뒤 다시 시도합니다.", 0);
        }
        throw new ApiError("릴레이 서버에 연결하지 못했어요.", 0);
      });
  }

  function reportError(error) {
    if (!error || error.status === 401) return;
    toast(error.message || "문제가 생겼어요.", "error");
  }

  // ---------------------------------------------------------------- login
  function showLoginError(message) {
    var node = $("#login-error");
    if (!node) return;
    node.textContent = message;
    hide(node, false);
  }

  function clearLoginError() {
    hide($("#login-error"), true);
  }

  function initGoogle() {
    clearLoginError();
    if (/YOUR_GOOGLE_CLIENT_ID/.test(CLIENT_ID) || !CLIENT_ID) {
      showLoginError("config.js의 GOOGLE_CLIENT_ID를 먼저 채워 주세요. (지금은 플레이스홀더입니다)");
      return;
    }
    if (/YOUR-RELAY-SERVICE/.test(RELAY) || !RELAY) {
      showLoginError("config.js의 RELAY_BASE_URL을 Render 주소로 채워 주세요.");
      return;
    }

    var attempts = 0;
    var timer = window.setInterval(function () {
      attempts += 1;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.clearInterval(timer);
        state.googleReady = true;
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: onCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: "popup",
        });
        var slot = $("#google-button");
        if (slot) {
          slot.replaceChildren();
          window.google.accounts.id.renderButton(slot, {
            type: "standard",
            theme: "outline",
            size: "large",
            text: "signin_with",
            shape: "pill",
            logo_alignment: "left",
            locale: "ko",
            width: 280,
          });
        }
        return;
      }
      if (attempts > 100) {
        window.clearInterval(timer);
        showLoginError("구글 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인한 뒤 새로 고쳐 주세요.");
      }
    }, 120);
  }

  function onCredential(response) {
    clearLoginError();
    if (!response || !response.credential) {
      showLoginError("구글 로그인 응답을 받지 못했어요. 다시 시도해 주세요.");
      return;
    }
    fetch(RELAY + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ id_token: response.credential }),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            if (res.ok && data.token) {
              state.session = data.token;
              state.email = data.email || "";
              try {
                sessionStorage.setItem(SESSION_KEY, data.token);
                sessionStorage.setItem(EMAIL_KEY, state.email);
              } catch (error) {
                /* 저장이 막혀도 이 탭에서는 계속 쓸 수 있다 */
              }
              enterApp();
              return;
            }
            var message = "로그인에 실패했어요. 다시 시도해 주세요.";
            if (res.status === 403) message = "허용된 구글 계정이 아니에요. 관리자 ALLOWED_EMAILS를 확인해 주세요.";
            if (res.status === 500) message = "릴레이 서버 설정(GOOGLE_CLIENT_ID 등)이 아직 비어 있어요.";
            if (res.status === 401) {
              message = "구글 토큰을 확인하지 못했어요. 다시 로그인해 주세요." + (data && data.detail ? " (" + data.detail + ")" : "");
            }
            showLoginError(message);
          });
      })
      .catch(function () {
        showLoginError("릴레이 서버에 연결하지 못했어요. 주소와 배포 상태를 확인해 주세요.");
      });
  }

  function enterApp() {
    hide($("#login-view"), true);
    hide($("#app-view"), false);
    var who = $("#who");
    if (who) {
      who.textContent = state.email || "";
      who.title = state.email || "";
    }
    startPolling();
    autoGrow($("#desk-input"));
    autoGrow($("#room-input"));
    refreshDesk();
    refreshRoom();
  }

  function handleUnauthorized(message) {
    stopPolling();
    state.session = null;
    state.email = "";
    state.deskItems = [];
    state.roomItems = [];
    state.hiddenIds.clear();
    try {
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(EMAIL_KEY);
    } catch (error) {
      /* ignore */
    }
    hide($("#app-view"), true);
    hide($("#login-view"), false);
    showLoginError(message || "세션이 만료됐어요. 다시 로그인해 주세요.");
    if (state.googleReady) initGoogle();
  }

  function restoreSession() {
    var token = null;
    var email = "";
    try {
      token = sessionStorage.getItem(SESSION_KEY);
      email = sessionStorage.getItem(EMAIL_KEY) || "";
    } catch (error) {
      token = null;
    }
    if (!token) {
      initGoogle();
      return;
    }
    state.session = token;
    state.email = email;
    api("/api/agent-chat/feed?limit=1")
      .then(function () {
        enterApp();
      })
      .catch(function (error) {
        if (error.status === 401) return; // 이미 로그인 화면으로 전환됨
        // 서버가 잠시 안 될 때도 세션은 살려 두고 앱을 연다
        enterApp();
      });
  }

  // -------------------------------------------------------------- polling
  function startPolling() {
    stopPolling();
    state.timers.desk = window.setInterval(function () {
      if (isActive("desk")) refreshDesk();
    }, DESK_POLL_MS);
    state.timers.room = window.setInterval(function () {
      if (isActive("room")) refreshRoom();
    }, ROOM_POLL_MS);
  }

  function stopPolling() {
    Object.keys(state.timers).forEach(function (key) {
      window.clearInterval(state.timers[key]);
      delete state.timers[key];
    });
  }

  // ------------------------------------------------------------- ack
  function ackRendered(items) {
    var ids = items
      .filter(function (item) {
        return item.status === "done" && !item.acked && !state.ackInFlight.has(item.id);
      })
      .map(function (item) {
        return item.id;
      });
    if (!ids.length) return Promise.resolve();
    ids.forEach(function (id) {
      state.ackInFlight.add(id);
    });
    return api("/api/muse-chat/replies-ack", { method: "POST", body: { ids: ids } })
      .then(function (data) {
        var acked = new Set(data.acknowledged || []);
        items.forEach(function (item) {
          if (acked.has(item.id)) item.acked = true;
        });
      })
      .catch(function () {
        /* 다음 폴링에서 다시 시도한다 */
      })
      .then(function () {
        ids.forEach(function (id) {
          state.ackInFlight.delete(id);
        });
      });
  }

  // ---------------------------------------------------------- 비서실 지시
  function emptyState(title, body) {
    var wrap = el("div", "empty-state");
    wrap.appendChild(el("strong", null, title));
    wrap.appendChild(el("span", null, body));
    return wrap;
  }

  function targetName(source) {
    return source === "pickle" ? "🥒 피클 AI" : "🎛️ 메타 뮤즈";
  }

  function deskCard(item) {
    var card = el("article", "desk-card");

    var head = el("div", "desk-head");
    head.appendChild(el("span", "desk-target", targetName(item.source)));
    var done = item.status === "done";
    head.appendChild(el("span", "chip " + (done ? "done" : "pending"), done ? "답변 완료" : "대기 중"));
    card.appendChild(head);

    card.appendChild(el("p", "desk-question", item.message));
    if (item.reply) {
      card.appendChild(el("p", "desk-answer", item.reply));
      card.appendChild(el("p", "desk-time", timeOf(item.replied_at || item.created_at) + " 답변"));
    } else {
      card.appendChild(el("p", "desk-answer", "아직 답장이 없어요. 도착하면 이 카드에 바로 붙습니다."));
      card.appendChild(el("p", "desk-time", timeOf(item.created_at) + " 접수"));
    }
    return card;
  }

  function renderDesk() {
    var list = $("#desk-list");
    if (!list) return;
    list.replaceChildren();
    if (!state.deskItems.length) {
      list.appendChild(
        emptyState(
          "아직 지시가 없어요",
          "대상과 내용을 적어 보내면, 답변이 도착하는 대로 이 목록에 카드로 쌓입니다."
        )
      );
      return;
    }
    state.deskItems.forEach(function (item) {
      list.appendChild(deskCard(item));
    });
  }

  function refreshDesk() {
    if (!state.session) return Promise.resolve();
    return api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        var singles = (data.items || []).filter(function (item) {
          return !item.meeting_id;
        });
        singles.sort(function (a, b) {
          return compareItems(b, a); // 최신이 위
        });
        state.deskItems = singles;
        renderDesk();
        if (isActive("desk")) return ackRendered(singles);
      })
      .catch(function (error) {
        if (isActive("desk")) reportError(error);
      });
  }

  function sendDesk(event) {
    if (event) event.preventDefault();
    var input = $("#desk-input");
    var button = $("#desk-send");
    var target = $("#desk-target");
    if (!input || state.sendingDesk) return;

    var message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }

    state.sendingDesk = true;
    if (button) button.disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: {
        message: message,
        source: target ? target.value : "pickle",
        meeting_turns: 1,
      },
    })
      .then(function () {
        input.value = "";
        autoGrow(input);
        toast("전달했어요. 답변이 오면 카드에 표시됩니다.");
        return refreshDesk();
      })
      .catch(reportError)
      .then(function () {
        state.sendingDesk = false;
        if (button) button.disabled = false;
      });
  }

  // -------------------------------------------------- 에이전트 채팅방
  function meetingChip(item) {
    var n = Number(item.turn_index) || 1;
    var max = Number(item.max_turns) || 1;
    return el("span", "turn-chip", "회의 " + n + "/" + max);
  }

  function stripHeader(text) {
    return String(text || "").replace(/^\[자동 회의 \d+\/\d+\]\s*주제:\s*/, "");
  }

  function messageSide(item) {
    if (item.meeting_id && Number(item.turn_index) === 1) return "me";
    if (item.source === "web") return "me";
    if (item.source === "pickle") return "pickle";
    return "muse";
  }

  function replySide(item) {
    if (item.source === "pickle") return "pickle";
    return "muse";
  }

  function bubble(side, text, item, isReply) {
    var person = PERSON[side];
    var row = el("div", "msg-row" + (side === "me" ? " mine" : ""));

    var avatar = el("div", "avatar " + side, person.avatar);
    avatar.setAttribute("aria-hidden", "true");

    var body = el("div", "msg-body");
    var meta = el("div", "msg-meta");
    meta.appendChild(el("span", "name-tag", person.name));
    meta.appendChild(el("span", null, timeOf(isReply ? item.replied_at : item.created_at)));
    if (item.meeting_id) meta.appendChild(meetingChip(item));
    body.appendChild(meta);

    var text_ = isReply ? String(text || "") : stripHeader(text);
    body.appendChild(el("div", "bubble " + side, text_));

    if (side === "me") {
      row.appendChild(body);
      row.appendChild(avatar);
    } else {
      row.appendChild(avatar);
      row.appendChild(body);
    }
    return row;
  }

  function relayBadge(item) {
    var n = Number(item.turn_index) || 1;
    var max = Number(item.max_turns) || 1;
    var name = item.source === "pickle" ? "피클 AI" : "메타 뮤즈";
    var status = item.status === "pending" ? "전달 중" : "전달 완료";
    var wrap = el("div", "relay-line");
    wrap.appendChild(el("span", "relay-badge", "🤝 회의 " + n + "/" + max + " · " + name + "에게 " + status));
    return wrap;
  }

  function waitingLine(item) {
    var wrap = el("div", "waiting");
    var name = item.source === "pickle" ? "피클 AI" : "메타 뮤즈";
    wrap.appendChild(el("span", null, name + "의 다음 답변을 기다려요"));
    wrap.appendChild(el("span", "dots"));
    return wrap;
  }

  function scrollRoomToBottom() {
    var list = $("#room-list");
    if (list) list.scrollTop = list.scrollHeight;
  }

  function renderRoom() {
    var list = $("#room-list");
    if (!list) return;
    var nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    var previousTop = list.scrollTop;

    list.replaceChildren();
    var visible = state.roomItems.filter(function (item) {
      return !state.hiddenIds.has(item.id);
    });

    if (!visible.length) {
      list.appendChild(
        emptyState(
          "아직 대화가 없어요",
          "1회 질문으로 한 번만 주고받거나, 자동 회의를 켜서 피클 AI와 메타 뮤즈가 번갈아 답하게 해 보세요."
        )
      );
      return;
    }

    var fragment = document.createDocumentFragment();
    visible.forEach(function (item) {
      var isRelay = !!item.meeting_id && Number(item.turn_index) > 1;
      if (isRelay) {
        fragment.appendChild(relayBadge(item));
      } else {
        fragment.appendChild(bubble(messageSide(item), item.message, item, false));
      }
      if (item.reply) {
        fragment.appendChild(bubble(replySide(item), item.reply, item, true));
      } else if (item.status === "pending") {
        fragment.appendChild(waitingLine(item));
      }
    });
    list.appendChild(fragment);

    if (nearBottom) {
      list.scrollTop = list.scrollHeight;
    } else {
      list.scrollTop = previousTop;
    }
  }

  function refreshRoom() {
    if (!state.session) return Promise.resolve();
    return api("/api/agent-chat/feed?limit=120")
      .then(function (data) {
        state.roomItems = mergeItems(state.roomItems, data.items || []);
        renderRoom();
        if (isActive("room")) return ackRendered(state.roomItems);
      })
      .catch(function (error) {
        if (isActive("room")) reportError(error);
      });
  }

  function sendRoom() {
    var input = $("#room-input");
    var button = $("#room-send");
    if (!input || state.sendingRoom) return;

    var message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }

    var meeting = state.roomMode === "meeting";
    var body = {
      message: message,
      source: "agent-room",
      meeting_turns: meeting ? state.meetingTurns : 1,
    };
    if (meeting) {
      body.topic = message.split("\n")[0].slice(0, 120);
    }

    state.sendingRoom = true;
    if (button) button.disabled = true;
    api("/api/muse-chat/send", { method: "POST", body: body })
      .then(function (data) {
        input.value = "";
        autoGrow(input);
        if (data && data.item) {
          state.roomItems = mergeItems(state.roomItems, [data.item]);
          renderRoom();
        }
        toast(meeting ? state.meetingTurns + "턴 회의를 시작했어요. 순서대로 이어집니다." : "메타 뮤즈에게 전달했어요.");
        return refreshRoom();
      })
      .catch(reportError)
      .then(function () {
        state.sendingRoom = false;
        if (button) button.disabled = false;
      });
  }

  // ------------------------------------------------------- 정리/되돌리기
  function updateUndoButton() {
    var undo = $("#undo-clear");
    if (undo) undo.disabled = state.hiddenIds.size === 0;
  }

  function clearView() {
    var visible = state.roomItems.filter(function (item) {
      return !state.hiddenIds.has(item.id);
    });
    if (!visible.length) {
      toast("정리할 대화가 없어요.");
      return;
    }
    visible.forEach(function (item) {
      state.hiddenIds.add(item.id);
    });
    renderRoom();
    updateUndoButton();
    toast("화면에서만 정리했어요. 기록은 서버에 그대로 있습니다.");
  }

  function undoClear() {
    if (!state.hiddenIds.size) return;
    state.hiddenIds.clear();
    renderRoom();
    updateUndoButton();
    toast("정리하기 전으로 되돌렸어요.");
  }

  // ------------------------------------------------------------- mode UI
  function applyMode() {
    $$(".seg-btn").forEach(function (button) {
      button.classList.toggle("is-active", button.dataset.mode === state.roomMode);
    });
    hide($("#turn-pills"), state.roomMode !== "meeting");
    $$(".pill").forEach(function (button) {
      button.classList.toggle("is-active", Number(button.dataset.turns) === state.meetingTurns);
    });

    var input = $("#room-input");
    var hint = $("#room-hint");
    if (!input) return;
    if (state.roomMode === "meeting") {
      input.placeholder =
        state.meetingTurns + "턴 회의로 논의할 주제를 적어 주세요 (피클 AI ↔ 메타 뮤즈)";
      if (hint) hint.textContent = "자동 회의는 " + state.meetingTurns + "턴까지 이어지고, 28초마다 새로 고칩니다.";
    } else {
      input.placeholder = "메타 뮤즈에게 한 번만 주고받을 말을 적어 주세요";
      if (hint) hint.textContent = "답변은 28초마다 새로 고칩니다.";
    }
  }

  function loadMode() {
    try {
      var saved = JSON.parse(sessionStorage.getItem(MODE_KEY) || "null");
      if (saved && (saved.mode === "single" || saved.mode === "meeting")) {
        state.roomMode = saved.mode;
      }
      var turns = Number(sessionStorage.getItem(TURNS_KEY) || 0);
      if (turns === 4 || turns === 6 || turns === 8) state.meetingTurns = turns;
    } catch (error) {
      state.roomMode = "single";
      state.meetingTurns = 4;
    }
  }

  function saveMode() {
    try {
      sessionStorage.setItem(MODE_KEY, JSON.stringify({ mode: state.roomMode }));
      sessionStorage.setItem(TURNS_KEY, String(state.meetingTurns));
    } catch (error) {
      /* 저장이 막혀도 이 탭에서는 동작한다 */
    }
  }

  // ---------------------------------------------------------------- tabs
  function switchTab(tab) {
    if (tab !== "desk" && tab !== "room") return;
    state.tab = tab;
    $$(".tab").forEach(function (button) {
      var active = button.dataset.tab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    var desk = $("#panel-desk");
    var room = $("#panel-room");
    if (desk) desk.classList.toggle("is-active", tab === "desk");
    if (room) room.classList.toggle("is-active", tab === "room");

    if (tab === "desk") {
      autoGrow($("#desk-input"));
      refreshDesk();
    } else {
      autoGrow($("#room-input"));
      scrollRoomToBottom();
      refreshRoom();
    }
  }

  // ------------------------------------------------------------ textarea
  function autoGrow(node) {
    if (!node) return;
    node.style.height = "auto";
    node.style.height = Math.min(node.scrollHeight, 132) + "px";
  }

  function bindInput(node, onSend) {
    if (!node) return;
    node.addEventListener("input", function () {
      autoGrow(node);
    });
    node.addEventListener("keydown", function (event) {
      if (event.key !== "Enter" || event.shiftKey) return;
      if (event.isComposing || event.keyCode === 229) return; // 한글 조합 중
      event.preventDefault();
      onSend();
    });
  }

  // ---------------------------------------------------------------- boot
  function bind() {
    $$(".tab").forEach(function (button) {
      button.addEventListener("click", function () {
        switchTab(button.dataset.tab);
      });
    });

    var deskForm = $("#desk-form");
    if (deskForm) deskForm.addEventListener("submit", sendDesk);

    var roomSend = $("#room-send");
    if (roomSend) roomSend.addEventListener("click", sendRoom);

    $$(".seg-btn").forEach(function (button) {
      button.addEventListener("click", function () {
        state.roomMode = button.dataset.mode === "meeting" ? "meeting" : "single";
        saveMode();
        applyMode();
      });
    });

    $$(".pill").forEach(function (button) {
      button.addEventListener("click", function () {
        var turns = Number(button.dataset.turns);
        if (turns === 4 || turns === 6 || turns === 8) {
          state.meetingTurns = turns;
          saveMode();
          applyMode();
        }
      });
    });

    var clearBtn = $("#clear-view");
    if (clearBtn) clearBtn.addEventListener("click", clearView);
    var undoBtn = $("#undo-clear");
    if (undoBtn) undoBtn.addEventListener("click", undoClear);

    var logout = $("#logout");
    if (logout) {
      logout.addEventListener("click", function () {
        handleUnauthorized("로그아웃했어요. 다시 들어오려면 구글로 로그인해 주세요.");
      });
    }

    var deskInput = $("#desk-input");
    var roomInput = $("#room-input");
    bindInput(deskInput, function () {
      sendDesk();
    });
    bindInput(roomInput, sendRoom);
    autoGrow(deskInput);
    autoGrow(roomInput);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      if (state.tab === "desk") refreshDesk();
      else refreshRoom();
    });
  }

  function boot() {
    loadMode();
    applyMode();
    bind();
    restoreSession();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
