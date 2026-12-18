
/* ============================================================
   ZAFARIFLOW
   Order & Project Management System
   ZafariTech Ltd | Just Name IT.

   Frontend application
   ============================================================ */


/* ==========m==================================================
   01. APPLICATION CONFIGURATION
   ============================================================ */

const CONFIG = {
    dashboardRefreshInterval: 15000,
    toastDuration: 3000,

    endpoints: {
        csrf: "/api/csrf",
        login: "/api/auth/login",
        logout: "/api/auth/logout",
        me: "/api/me",

        dashboard: "/api/admin/dashboard",
        orders: "/api/admin/orders",
        developers: "/api/admin/developers",
        activity: "/api/admin/activity",

        developerOrders: "/api/developer/orders",
        profile: "/api/profile",
        agents: "/api/admin/agents",
        adminReferrals: "/api/admin/referrals",
        adminCommissions: "/api/admin/commissions",
        agentDashboard: "/api/agent/dashboard",
        agentReferrals: "/api/agent/referrals",
        agentCommissions: "/api/agent/commissions",
        notifications: "/api/notifications"
    },

    statuses: [
        "new",
        "assigned",
        "in_progress",
        "review",
        "changes_requested",
        "completed",
        "cancelled"
    ],

    priorities: [
        "low",
        "normal",
        "high",
        "urgent"
    ],

    paymentStatuses: [
        "pending",
        "deposit_paid",
        "paid",
        "refunded"
    ]
};


/* ============================================================
   02. APPLICATION STATE
   ============================================================ */

const state = {
    currentUser: null,
    csrfToken: null,
    activePage: "dashboard",
    dashboardTimer: null,
    notificationTimer: null,
    notifications: [],
    notificationUnread: 0,
    toastTimer: null,
    currentModal: null,
    dashboardLoading: false,
    orderFilters: {}
};

/* ============================================================
   03. DOM UTILITIES
   ============================================================ */

const $ = (selector, context = document) =>
    context.querySelector(selector);

const $$ = (selector, context = document) =>
    [...context.querySelectorAll(selector)];

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function formatTitle(value) {
    return String(value || "")
        .replaceAll("_", " ")
        .replace(/\b\w/g, character => character.toUpperCase());
}

function formatDate(value) {
    if (!value) return "Not set";

    const date = new Date(`${value}T00:00:00`);

    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return new Intl.DateTimeFormat("en", {
        day: "numeric",
        month: "short",
        year: "numeric"
    }).format(date);
}

function formatDateTime(value) {
    if (!value) return "—";

    const date = new Date(value.replace(" ", "T"));

    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return new Intl.DateTimeFormat("en", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    }).format(date);
}

function getInitials(name) {
    return String(name || "User")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map(part => part[0].toUpperCase())
        .join("");
}

function isOverdue(deadline, status) {
    if (!deadline || ["completed", "cancelled"].includes(status)) {
        return false;
    }

    const dueDate = new Date(`${deadline}T23:59:59`);

    return dueDate < new Date();
}

function setButtonLoading(button, loading, label = "Please wait...") {
    if (!button) return;

    if (loading) {
        button.dataset.originalText = button.textContent;
        button.textContent = label;
        button.disabled = true;
    } else {
        button.textContent = button.dataset.originalText || button.textContent;
        button.disabled = false;
    }
}


/* ============================================================
   04. NOTIFICATIONS
   ============================================================ */

function showToast(message, type = "success") {
    const toast = $("#toast");

    if (!toast) return;

    clearTimeout(state.toastTimer);

    toast.textContent = message;
    toast.className = `toast show ${type}`;

    state.toastTimer = setTimeout(() => {
        toast.classList.remove("show");
    }, CONFIG.toastDuration);
}


/* ============================================================
   05. API COMMUNICATION
   ============================================================ */

async function api(url, options = {}) {
    const method = (options.method || "GET").toUpperCase();

    const headers = {
        ...(options.headers || {})
    };

    if (options.body && !(options.body instanceof FormData)) {
        headers["Content-Type"] = "application/json";
    }

    if (!["GET", "HEAD"].includes(method)) {
        if (!state.csrfToken) {
            throw new Error("Your session has expired. Please sign in again.");
        }

        headers["X-CSRF-Token"] = state.csrfToken;
    }

    const response = await fetch(url, {
        ...options,
        method,
        headers,
        credentials: "same-origin"
    });

    const data = await response.json().catch(() => ({}));

    if (response.status === 401 && state.currentUser) {
        stopDashboardRefresh();
        stopNotificationRefresh();

        state.currentUser = null;
        state.csrfToken = null;

        showLogin();

        throw new Error("Your session has expired. Please sign in again.");
    }

    if (!response.ok) {
        throw new Error(data.error || `Request failed (${response.status}).`);
    }

    return data;
}


/* ============================================================
   05A. PERSISTENT NOTIFICATIONS
   ============================================================ */

function relativeNotificationTime(value) {
    const date = new Date(`${String(value).replace(" ", "T")}Z`);
    if (Number.isNaN(date.getTime())) return value || "";
    const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (seconds < 60) return "Just now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
    return date.toLocaleDateString();
}

function notificationIcon(type) {
    if (type.includes("commission")) return "$";
    if (type.includes("referral")) return "↗";
    if (type.includes("developer")) return "✦";
    return "▤";
}

function renderNotificationItems(items, compact = false) {
    if (!items.length) return `<div class="notification-empty"><span>✓</span><strong>You're all caught up</strong><small>New updates will appear here.</small></div>`;
    return items.map(item => `
        <button type="button" class="notification-item ${item.is_read ? "" : "unread"}" data-notification-id="${Number(item.id)}" data-notification-page="${escapeHTML(item.target_page || "notifications")}" aria-label="${escapeHTML(item.title)}. ${escapeHTML(item.message)}">
            <span class="notification-item-icon">${notificationIcon(String(item.type || ""))}</span>
            <span class="notification-item-copy"><strong>${escapeHTML(item.title)}</strong><span>${escapeHTML(item.message)}</span><small>${escapeHTML(relativeNotificationTime(item.created_at))}</small></span>
            ${item.is_read ? "" : `<span class="notification-unread-dot" aria-label="Unread"></span>`}
        </button>
    `).join("");
}

async function refreshNotifications() {
    if (!state.currentUser) return;
    try {
        const data = await api(`${CONFIG.endpoints.notifications}?limit=30`);
        state.notifications = data.notifications || [];
        state.notificationUnread = Number(data.unreadCount || 0);
        const badge = $("#notificationBadge");
        if (badge) {
            badge.textContent = state.notificationUnread > 99 ? "99+" : String(state.notificationUnread);
            badge.hidden = state.notificationUnread === 0;
        }
        const list = $("#notificationList");
        if (list) list.innerHTML = renderNotificationItems(state.notifications.slice(0, 8), true);
        const summary = $("#notificationSummary");
        if (summary) summary.textContent = state.notificationUnread ? `${state.notificationUnread} unread` : "You're up to date";
        if (state.activePage === "notifications") renderNotificationsPageContent();
    } catch (error) {
        console.error("Unable to refresh notifications:", error);
    }
}

async function openNotification(itemId, targetPage) {
    try {
        await api(`${CONFIG.endpoints.notifications}/${itemId}/read`, { method: "PATCH", body: JSON.stringify({}) });
        await refreshNotifications();
        $("#notificationPanel")?.setAttribute("hidden", "");
        $("#notificationBell")?.setAttribute("aria-expanded", "false");
        const roleFallback = state.currentUser.role === "admin" ? "dashboard" : state.currentUser.role === "agent" ? "agent-dashboard" : "my-work";
        const allowed = {
            admin: ["dashboard", "orders", "referrals", "commissions", "notifications"],
            agent: ["agent-dashboard", "agent-referrals", "agent-commissions", "notifications"],
            developer: ["my-work", "notifications"]
        }[state.currentUser.role] || [];
        await loadPage(allowed.includes(targetPage) ? targetPage : roleFallback);
    } catch (error) {
        showToast(error.message, "error");
    }
}

function bindNotificationCenter() {
    const bell = $("#notificationBell");
    const panel = $("#notificationPanel");
    if (!bell || !panel || bell.dataset.bound) return;
    bell.addEventListener("click", async event => {
        event.stopPropagation();
        const opening = panel.hidden;
        panel.hidden = !opening;
        bell.setAttribute("aria-expanded", String(opening));
        if (opening) await refreshNotifications();
    });
    panel.addEventListener("click", event => event.stopPropagation());
    $("#notificationList")?.addEventListener("click", event => {
        const button = event.target.closest("[data-notification-id]");
        if (button) openNotification(Number(button.dataset.notificationId), button.dataset.notificationPage);
    });
    $("#markAllNotificationsRead")?.addEventListener("click", async () => {
        try {
            await api(`${CONFIG.endpoints.notifications}/read-all`, { method: "PATCH", body: JSON.stringify({}) });
            await refreshNotifications();
        } catch (error) { showToast(error.message, "error"); }
    });
    $("#viewAllNotifications")?.addEventListener("click", () => {
        panel.hidden = true;
        bell.setAttribute("aria-expanded", "false");
        loadPage("notifications");
    });
    document.addEventListener("click", event => {
        if (!event.target.closest(".notification-wrap")) {
            panel.hidden = true;
            bell.setAttribute("aria-expanded", "false");
        }
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            panel.hidden = true;
            bell.setAttribute("aria-expanded", "false");
        }
    });
    bell.dataset.bound = "true";
}

async function notificationsPage() {
    const data = await api(`${CONFIG.endpoints.notifications}?limit=100`);
    state.notifications = data.notifications || [];
    state.notificationUnread = Number(data.unreadCount || 0);
    renderNotificationsPageContent();
}

function renderNotificationsPageContent() {
    const content = $("#content");
    if (!content || state.activePage !== "notifications") return;
    content.innerHTML = `
        <section class="panel notifications-page">
            <div class="notifications-page-heading"><div><h2>All notifications</h2><p>Updates about your work, referrals and commissions.</p></div><button id="notificationsPageReadAll" class="secondary" type="button" ${state.notificationUnread ? "" : "disabled"}>Mark all as read</button></div>
            <div class="notifications-page-list">${renderNotificationItems(state.notifications)}</div>
        </section>`;
    $("#notificationsPageReadAll")?.addEventListener("click", async () => {
        try {
            await api(`${CONFIG.endpoints.notifications}/read-all`, { method: "PATCH", body: JSON.stringify({}) });
            await refreshNotifications();
        } catch (error) { showToast(error.message, "error"); }
    });
    $$(".notifications-page-list [data-notification-id]").forEach(button => button.addEventListener("click", () => openNotification(Number(button.dataset.notificationId), button.dataset.notificationPage)));
}

function startNotificationRefresh() {
    stopNotificationRefresh();
    refreshNotifications();
    state.notificationTimer = setInterval(() => {
        if (!document.hidden) refreshNotifications();
    }, 30000);
}

function stopNotificationRefresh() {
    if (state.notificationTimer) clearInterval(state.notificationTimer);
    state.notificationTimer = null;
}

/* ============================================================
   06. BRANDING AND AUTHENTICATION
   ============================================================ */

function showLogin() {
    $("#loginView")?.classList.remove("hidden");
    $("#appView")?.classList.add("hidden");

    if ($("#loginForm")) {
        $("#loginForm").reset();
    }

    if ($("#loginError")) {
        $("#loginError").textContent = "";
    }
}

function showApplication() {
    if (!state.currentUser) return;

    $("#loginView")?.classList.add("hidden");
    $("#appView")?.classList.remove("hidden");

    renderUserProfile();
    renderNavigation();
    bindTopNavigation();
    bindNotificationCenter();
    startNotificationRefresh();

    const landingPage = state.currentUser.role === "admin"
        ? "dashboard"
        : state.currentUser.role === "agent"
            ? "agent-dashboard"
            : "my-work";
    loadPage(landingPage);
}

function renderUserProfile() {
    const user = state.currentUser;
    const profile = $("#profile");

    if (!user || !profile) return;

    profile.innerHTML = `
        <button class="user-profile profile-launch" id="openProfileButton" type="button" aria-label="Open your profile">
            ${user.profile_image
                ? `<img class="user-avatar profile-avatar-image" src="${escapeHTML(user.profile_image)}" alt="">`
                : `<span class="user-avatar">${escapeHTML(getInitials(user.name))}</span>`}
            <span class="user-information">
                <strong>${escapeHTML(user.name)}</strong>
                <small>${escapeHTML(formatTitle(user.role))}</small>
            </span>
            <span class="profile-chevron">↗</span>
        </button>
    `;
    $("#openProfileButton")?.addEventListener("click", () => loadPage("profile"));
}

async function handleLogin(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const button = $("button[type='submit']", form);
    const errorElement = $("#loginError");

    if (errorElement) errorElement.textContent = "";

    const credentials = Object.fromEntries(
        new FormData(form)
    );

    setButtonLoading(button, true, "Signing in...");

    try {
        const result = await api(CONFIG.endpoints.login, {
            method: "POST",
            body: JSON.stringify(credentials)
        });

        state.csrfToken = result.csrfToken;
        if (result.twoFactorRequired) {
            await renderAdminTwoFactorChallenge(Boolean(result.setupRequired));
            return;
        }
        state.currentUser = result.user;
        form.reset();
        showApplication();

    } catch (error) {
        if (errorElement) errorElement.textContent = error.message;
    } finally {
        setButtonLoading(button, false);
    }
}

async function renderAdminTwoFactorChallenge(setupRequired) {
    const card = $("#loginForm");
    if (!card) return;
    let setup = null;
    if (setupRequired) setup = await api("/api/auth/2fa/setup", { method: "POST", body: JSON.stringify({}) });
    card.innerHTML = `
      <img class="login-logo" src="/assets/images/zafaritech-logo.png" alt="ZafariTech logo">
      <p class="eyebrow">ADMINISTRATOR SECURITY</p>
      <h1>${setupRequired ? "Set up two-factor authentication" : "Verify your identity"}</h1>
      <p class="muted">${setupRequired ? "Add this key to Google Authenticator, Microsoft Authenticator or another TOTP app. Enter the six-digit code to finish setup." : "Enter the six-digit code from your authenticator app. You may also use an unused backup code."}</p>
      ${setupRequired ? `<label>Authenticator setup key<input readonly value="${escapeHTML(setup.secret)}" onclick="this.select()"></label><p class="muted">Manual setup key. Keep it private. You can also add the otpauth URI to a compatible authenticator.</p>` : ""}
      <label>Verification code<input id="adminTotpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required></label>
      <button type="button" class="primary full" id="verifyAdminTotp">${setupRequired ? "Enable 2FA and sign in" : "Verify and sign in"}</button>
      <p id="loginError" class="error" role="alert"></p>
      <button type="button" class="secondary full" id="cancelAdminTotp">Back to sign in</button>
    `;
    $("#cancelAdminTotp")?.addEventListener("click", () => window.location.reload());
    $("#verifyAdminTotp")?.addEventListener("click", async buttonEvent => {
      const button = buttonEvent.currentTarget;
      const token = $("#adminTotpCode")?.value.trim();
      const error = $("#loginError");
      if (!token) { if (error) error.textContent = "Enter your verification code."; return; }
      setButtonLoading(button, true, "Verifying...");
      try {
        const result = await api(setupRequired ? "/api/auth/2fa/confirm" : "/api/auth/2fa/verify", {
          method: "POST", body: JSON.stringify({ token })
        });
        state.currentUser = result.user;
        state.csrfToken = result.csrfToken;
        if (Array.isArray(result.backupCodes) && result.backupCodes.length) {
          card.innerHTML = `<h1>Save your backup codes</h1><p class="muted">These codes are shown once. Store them somewhere secure.</p><textarea readonly rows="8">${result.backupCodes.join("\n")}</textarea><button id="continueAfterBackup" class="primary full" type="button">I have saved my codes</button>`;
          $("#continueAfterBackup")?.addEventListener("click", showApplication);
          return;
        }
        showApplication();
      } catch (error) {
        if ($( "#loginError")) $("#loginError").textContent = error.message;
      } finally {
        if (button.isConnected) setButtonLoading(button, false);
      }
    });
}

async function handleLogout() {
    stopDashboardRefresh();
    stopNotificationRefresh();

    try {
        await api(CONFIG.endpoints.logout, {
            method: "POST",
            body: JSON.stringify({})
        });
    } catch (error) {
        console.error("Logout error:", error);
    }

    state.currentUser = null;
    state.csrfToken = null;

    showLogin();
}


/* ============================================================
   07. NAVIGATION
   ============================================================ */

const NAVIGATION = {
    admin: [
        { id: "dashboard", label: "Overview", icon: "⌂" },
        {
            label: "Orders",
            icon: "▤",
            children: [
                { id: "orders", label: "All Orders" },
                { id: "archived", label: "Archive" }
            ]
        },
        {
            label: "Team",
            icon: "♙",
            children: [
                { id: "developers", label: "Developers" },
                { id: "agents", label: "Agents" }
            ]
        },
        {
            label: "Referrals",
            icon: "↗",
            children: [
                { id: "referrals", label: "All Referrals" },
                { id: "commissions", label: "Commissions" }
            ]
        },
        { id: "activity", label: "Activity", icon: "◷" }
    ],
    developer: [
        { id: "my-work", label: "My Projects", icon: "▣" }
    ],
    agent: [
        { id: "agent-dashboard", label: "Overview", icon: "⌂" },
        { id: "agent-referrals", label: "My Referrals", icon: "↗" },
        { id: "agent-commissions", label: "Commissions", icon: "$" }
    ]
};

const PAGE_TITLES = {
    dashboard: "Overview",
    orders: "Orders",
    developers: "Developers",
    activity: "Activity Log",
    "my-work": "My Projects",
    profile: "My Profile",
    archived: "Archived Orders",
    agents: "Agent Accounts",
    referrals: "Referrals",
    commissions: "Commissions",
    "agent-dashboard": "Agent Overview",
    "agent-referrals": "My Referrals",
    "agent-commissions": "My Commissions",
    notifications: "Notifications"
};

function renderNavigation() {
    const navigation = $("#navigation");
    if (!navigation || !state.currentUser) return;

    const items = NAVIGATION[state.currentUser.role] || [];
    const isActive = item => item.id === state.activePage ||
        (item.children || []).some(child => child.id === state.activePage);

    navigation.innerHTML = items.map((item, index) => {
        if (!item.children) {
            return `
                <button class="nav-btn topnav-link ${state.activePage === item.id ? "active" : ""}"
                    data-page="${item.id}" type="button">
                    <span class="nav-icon" aria-hidden="true">${item.icon}</span>
                    <span class="nav-label">${item.label}</span>
                </button>`;
        }

        const menuId = `nav-submenu-${index}`;
        return `
            <div class="nav-dropdown ${isActive(item) ? "has-active" : ""}">
                <button class="nav-btn topnav-link nav-dropdown-trigger ${isActive(item) ? "active" : ""}"
                    type="button" aria-expanded="false" aria-controls="${menuId}">
                    <span class="nav-icon" aria-hidden="true">${item.icon}</span>
                    <span class="nav-label">${item.label}</span>
                    <span class="nav-caret" aria-hidden="true">⌄</span>
                </button>
                <div class="nav-dropdown-menu" id="${menuId}">
                    ${item.children.map(child => `
                        <button class="nav-dropdown-item ${state.activePage === child.id ? "active" : ""}"
                            data-page="${child.id}" type="button">${child.label}</button>
                    `).join("")}
                </div>
            </div>`;
    }).join("") + `
        <button id="mobileLogoutBtn" class="mobile-drawer-logout" type="button">
            Sign out ↗
        </button>`;

    $("#mobileLogoutBtn")?.addEventListener("click", handleLogout);

    $$("[data-page]", navigation).forEach(button => {
        button.addEventListener("click", () => {
            const page = button.dataset.page;
            closeNavigationMenus(true);
            loadPage(page);
        });
    });

    $$(".nav-dropdown-trigger", navigation).forEach(button => {
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();

            const dropdown = button.closest(".nav-dropdown");
            if (!dropdown) return;

            const willOpen = !dropdown.classList.contains("open");

            // Keep only one submenu open at a time.
            closeNavigationMenus(false);

            if (willOpen) {
                dropdown.classList.add("open");
                button.setAttribute("aria-expanded", "true");
            }
        });
    });
}

function closeNavigationMenus(closeDrawer = true) {
    $$(".nav-dropdown.open").forEach(dropdown => {
        dropdown.classList.remove("open");
        $(".nav-dropdown-trigger", dropdown)?.setAttribute("aria-expanded", "false");
    });

    if (closeDrawer) {
        $("#appView")?.classList.remove("mobile-nav-open");
        $("#mobileMenuBtn")?.setAttribute("aria-expanded", "false");
        $("#mobileMenuBtn")?.setAttribute("aria-label", "Open navigation");
    }
}

function bindTopNavigation() {
    const menuButton = $("#mobileMenuBtn");

    if (menuButton && !menuButton.dataset.bound) {
        menuButton.addEventListener("click", event => {
            event.stopPropagation();
            const appView = $("#appView");
            const isOpen = appView?.classList.toggle("mobile-nav-open") || false;

            menuButton.setAttribute("aria-expanded", String(isOpen));
            menuButton.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");

            if (!isOpen) closeNavigationMenus(false);
        });
        menuButton.dataset.bound = "true";
    }

    const backdrop = $("#navBackdrop");
    if (backdrop && !backdrop.dataset.bound) {
        backdrop.addEventListener("click", () => closeNavigationMenus(true));
        backdrop.dataset.bound = "true";
    }

    const logoutButton = $("#topLogoutBtn");
    if (logoutButton && !logoutButton.dataset.bound) {
        logoutButton.addEventListener("click", handleLogout);
        logoutButton.dataset.bound = "true";
    }

    if (!document.documentElement.dataset.topNavigationBound) {
        document.addEventListener("click", event => {
            if (!event.target.closest(".nav-dropdown")) {
                closeNavigationMenus(false);
            }
        });

        document.addEventListener("keydown", event => {
            if (event.key === "Escape") closeNavigationMenus(true);
        });

        // Prevent background page scrolling while the mobile drawer is open.
        document.addEventListener("touchmove", event => {
            if (
                $("#appView")?.classList.contains("mobile-nav-open") &&
                !event.target.closest(".top-navigation")
            ) {
                event.preventDefault();
            }
        }, { passive: false });

        document.documentElement.dataset.topNavigationBound = "true";
    }
}

/* ============================================================
   PAGE NAVIGATION
   ============================================================ */

async function loadPage(page, options = {}) {
    if (!state.currentUser) return;

    const role = state.currentUser.role;
    const adminPages = ["dashboard", "orders", "developers", "activity", "profile", "archived", "agents", "referrals", "commissions", "notifications"];
    const developerPages = ["my-work", "profile", "notifications"];
    const agentPages = ["agent-dashboard", "agent-referrals", "agent-commissions", "profile", "notifications"];

    if (
        (role === "admin" && !adminPages.includes(page)) ||
        (role === "developer" && !developerPages.includes(page)) ||
        (role === "agent" && !agentPages.includes(page))
    ) {
        page = role === "admin" ? "dashboard" : role === "agent" ? "agent-dashboard" : "my-work";
        options = {};
    }

    state.activePage = page;
    stopDashboardRefresh();
    renderNavigation();

    const title = PAGE_TITLES[page] || "Workspace";
    $("#pageTitle").textContent = title;
    $("#content").innerHTML = `<div class="panel empty">Loading ${escapeHTML(title.toLowerCase())}...</div>`;

    try {
        switch (page) {
            case "dashboard": await dashboard(); startDashboardRefresh(); break;
            case "orders": state.orderFilters = { ...options }; await orders(state.orderFilters); break;
            case "developers": await developers(); break;
            case "activity": await activity(); break;
            case "my-work": await myWork(); startDashboardRefresh(); break;
            case "profile": await profilePage(); break;
            case "archived": await archivedOrders(); break;
            case "agents": await adminAgentsPage(); break;
            case "referrals": await adminReferralsPage(); break;
            case "commissions": await adminCommissionsPage(); break;
            case "agent-dashboard": await agentDashboardPage(); break;
            case "agent-referrals": await agentReferralsPage(); break;
            case "agent-commissions": await agentCommissionsPage(); break;
            case "notifications": await notificationsPage(); break;
            default: throw new Error("The requested page does not exist.");
        }
    } catch (error) {
        renderError(error.message);
    }
}

function renderError(message) {
    $("#content").innerHTML = `
        <div class="panel error">
            <strong>Unable to load this section</strong>
            <p>${escapeHTML(message)}</p>
            <button class="secondary" id="retryPage" type="button">
                Try again
            </button>
        </div>
    `;

    $("#retryPage")?.addEventListener("click", () => {
        loadPage(
            state.activePage,
            state.activePage === "orders" ? state.orderFilters : {}
        );
    });
}

/* ============================================================
   08. REUSABLE UI COMPONENTS
   ============================================================ */

function renderStatCard(label, value, icon, description = "", variant = "default") {
    return `
        <article class="stat stat-${escapeHTML(variant)}">
            <div class="stat-header">
                <span>${escapeHTML(label)}</span>
                <span class="stat-icon" aria-hidden="true">${icon}</span>
            </div>

            <strong>${escapeHTML(value ?? 0)}</strong>

            ${description
                ? `<small>${escapeHTML(description)}</small>`
                : ""
            }
            <span class="stat-action" aria-hidden="true">Workspace metric</span>
        </article>
    `;
}

/* ============================================================
   INTERACTIVE DASHBOARD STATISTICS
   ============================================================ */

function renderDashboardStat(
    label,
    value,
    icon,
    description,
    status
) {
    const variants = {
        all: "total",
        developer_all: "total",
        in_progress: "progress",
        review: "review",
        completed: "completed",
        changes_requested: "attention"
    };
    const variant = variants[status] || "default";

    return `
        <article
            class="stat stat-clickable stat-${variant}"
            role="button"
            tabindex="0"
            data-dashboard-status="${escapeHTML(status)}"
            aria-label="View ${escapeHTML(label)}"
        >
            <div class="stat-header">
                <span>${escapeHTML(label)}</span>
                <span class="stat-icon" aria-hidden="true">${icon}</span>
            </div>

            <strong>${Number(value) || 0}</strong>

            <small>${escapeHTML(description)}</small>
            <span class="stat-action" aria-hidden="true">View details <span>↗</span></span>
        </article>
    `;
}


function renderStatusBadge(value) {
    return `
        <span class="badge ${escapeHTML(value)}">
            ${escapeHTML(formatTitle(value))}
        </span>
    `;
}

function renderEmptyState(title, description, icon = "▤") {
    return `
        <div class="empty-state">
            <div class="empty-state-icon">${icon}</div>
            <h3>${escapeHTML(title)}</h3>
            <p>${escapeHTML(description)}</p>
        </div>
    `;
}

function renderSectionHeading(title, subtitle = "", action = "") {
    return `
        <div class="section-head">
            <div>
                <h2>${escapeHTML(title)}</h2>
                ${subtitle
                    ? `<p class="muted">${escapeHTML(subtitle)}</p>`
                    : ""
                }
            </div>

            ${action}
        </div>
    `;
}


/* ============================================================
   09. ORDER TABLE
   ============================================================ */

function renderOrderTable(rows, isAdmin = false) {
    if (!rows.length) {
        return renderEmptyState(
            "No projects yet",
            "New customer orders and assigned projects will appear here.",
            "▤"
        );
    }

    return `
        <div class="panel table-panel">
            <table class="table">
                <thead>
                    <tr>
                        <th>Order</th>
                        <th>Customer</th>
                        <th>Project</th>
                        ${isAdmin ? "<th>Developer</th>" : ""}
                        <th>Priority</th>
                        <th>Status</th>
                        <th>Deadline</th>
                        <th>Action</th>
                    </tr>
                </thead>

                <tbody>
                    ${rows.map(order => `
                        <tr>
                            <td>
                                <strong>${escapeHTML(order.order_code)}</strong>
                            </td>

                            <td>${escapeHTML(order.customer_name)}</td>

                            <td>${escapeHTML(order.project_title)}</td>

                            ${isAdmin ? `
                                <td>
                                    ${escapeHTML(order.developer_name || "Unassigned")}
                                </td>
                            ` : ""}

                            <td>${renderStatusBadge(order.priority)}</td>

                            <td>${renderStatusBadge(order.status)}</td>

                            <td>
                                <span class="${isOverdue(order.deadline, order.status) ? "overdue" : ""}">
                                    ${escapeHTML(formatDate(order.deadline))}
                                </span>
                            </td>

                            <td>
                                <button
                                    class="secondary"
                                    type="button"
                                    data-open-order="${order.id}"
                                >
                                    Open
                                </button>
                            </td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        </div>
    `;
}

function bindOrderButtons(context = document) {
    $$("[data-open-order]", context).forEach(button => {
        button.addEventListener("click", () => {
            openOrder(button.dataset.openOrder);
        });
    });
}


/* ============================================================
   10. DASHBOARD CHARTS
   ============================================================ */

/* ============================================================
   INTERACTIVE PROJECT DISTRIBUTION CHART
   ============================================================ */

function renderStatusChart(orders) {
    const counts = {};

    CONFIG.statuses.forEach(status => {
        counts[status] = 0;
    });

    orders.forEach(order => {
        if (counts[order.status] !== undefined) {
            counts[order.status]++;
        }
    });

    const total = orders.length || 1;

    const chartItems = [
        { status: "new", color: "chart-new" },
        { status: "assigned", color: "chart-assigned" },
        { status: "in_progress", color: "chart-progress" },
        { status: "review", color: "chart-review" },
        { status: "changes_requested", color: "chart-review" },
        { status: "completed", color: "chart-completed" },
        { status: "cancelled", color: "chart-cancelled" }
    ];

    return `
        <div class="chart-list">

            ${chartItems.map(item => {
                const count = counts[item.status];
                const percentage = Math.round(
                    (count / total) * 100
                );

                return `
                    <div
                        class="chart-item chart-item-clickable"
                        role="button"
                        tabindex="0"
                        data-dashboard-status="${escapeHTML(item.status)}"
                    >
                        <div class="chart-label">
                            <span>
                                ${escapeHTML(formatTitle(item.status))}
                            </span>

                            <strong>${count}</strong>
                        </div>

                        <div class="chart-track">
                            <div
                                class="chart-bar ${item.color}"
                                style="width:${percentage}%"
                            ></div>
                        </div>
                    </div>
                `;
            }).join("")}

        </div>
    `;
}

/* ============================================================
   INTERACTIVE DEVELOPER WORKLOAD
   ============================================================ */

function renderWorkloadChart(developers) {
    if (!developers.length) {
        return renderEmptyState(
            "No developers yet",
            "Add developers to start tracking project workload.",
            "♙"
        );
    }

    const maximum = Math.max(
        1,
        ...developers.map(
            developer => Number(developer.active_count) || 0
        )
    );

    return `
        <div class="workload-list">

            ${developers.map(developer => {
                const count = Number(developer.active_count) || 0;

                const percentage = (count / maximum) * 100;

                return `
                    <div
                        class="workload-item workload-item-clickable"
                        role="button"
                        tabindex="0"
                        data-dashboard-developer="${escapeHTML(developer.id)}"
                    >
                        <div class="workload-header">
                            <span>
                                ${escapeHTML(developer.name)}
                            </span>

                            <strong>${count} projects</strong>
                        </div>

                        <div class="chart-track">
                            <div
                                class="chart-bar chart-workload"
                                style="width:${percentage}%"
                            ></div>
                        </div>
                    </div>
                `;
            }).join("")}

        </div>
    `;
}

/* ============================================================
   DASHBOARD INTERACTION HANDLERS
   ============================================================ */

function bindDashboardInteractions() {

    $$("[data-dashboard-status]").forEach(element => {

        const openFilteredOrders = () => {
            const status = element.dataset.dashboardStatus;

            loadPage("orders", status === "all" ? {} : { status });
        };

        element.addEventListener("click", openFilteredOrders);

        element.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openFilteredOrders();
            }
        });
    });

    $$("[data-dashboard-developer]").forEach(element => {

        const openDeveloperOrders = () => {
            const developerId =
                element.dataset.dashboardDeveloper;

            loadPage("orders", {
                developer_id: developerId
            });
        };

        element.addEventListener("click", openDeveloperOrders);

        element.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openDeveloperOrders();
            }
        });
    });
}

/* ============================================================
   11. ADMIN DASHBOARD
   ============================================================ */

async function dashboard() {
    const [data, orders] = await Promise.all([
        api(CONFIG.endpoints.dashboard),
        api(CONFIG.endpoints.orders)
    ]);

    const counts = data.counts || {};
    const developers = data.developers || [];

    const overdueOrders = orders.filter(order =>
        isOverdue(order.deadline, order.status)
    );

    const content = `
        <section class="welcome-banner">
            <div class="welcome-content">
                <span class="eyebrow">ZAFARITECH / OPERATIONS</span>

                <h2>
                    Welcome back, ${escapeHTML(state.currentUser.name.split(" ")[0])}.
                </h2>

                <p>
                    Here's an overview of your projects and business operations.
                </p>
            </div>

            <div class="welcome-brand">
                <img
                    src="/assets/images/zafaritech-logo-white.png"
                    alt="ZafariTech"
                >
            </div>
        </section>

        <section class="dashboard-stats">
            ${renderDashboardStat("Total orders", counts.total, "▤", "All registered customer orders", "all")}

            ${renderDashboardStat("In progress", counts.in_progress_count, "◷", "Projects currently being developed", "in_progress")}

            ${renderDashboardStat("Awaiting review", counts.review_count, "✓", "Projects requiring approval", "review")}

            ${renderDashboardStat("Completed", counts.completed_count, "★", "Successfully completed projects", "completed")}
        </section>

        <section class="dashboard-alerts">
            ${overdueOrders.length ? `
                <div class="alert-card alert-warning">
                    <strong>${overdueOrders.length} overdue project(s)</strong>
                    <span>Review deadlines and follow up with assigned developers.</span>
                </div>
            ` : `
                <div class="alert-card alert-success">
                    <strong>You're on track</strong>
                    <span>No overdue active projects detected.</span>
                </div>
            `}
        </section>

        <section class="dashboard-grid">
            <article class="panel">
                ${renderSectionHeading(
                    "Project distribution",
                    "Current status of all registered orders"
                )}

                ${renderStatusChart(orders)}
            </article>

            <article class="panel">
                ${renderSectionHeading(
                    "Developer workload",
                    "Active projects assigned to each developer"
                )}

                ${renderWorkloadChart(developers)}
            </article>
        </section>

        ${renderSectionHeading(
            "Recent orders",
            "Keep track of the latest customer projects",
            '<button class="primary" id="createOrderButton">+ Create order</button>'
        )}

        <div id="dashboardOrders">
            ${renderOrderTable(data.recent || [], true)}
        </div>

        ${renderSectionHeading(
            "Developer overview",
            "Your development team's current workload"
        )}

        <div class="panel table-panel">
            <table class="table">
                <thead>
                    <tr>
                        <th>Developer</th>
                        <th>Email</th>
                        <th>Active projects</th>
                        <th>Account</th>
                    </tr>
                </thead>

                <tbody>
                    ${developers.map(developer => `
                        <tr>
                            <td><strong>${escapeHTML(developer.name)}</strong></td>
                            <td class="email-cell">${escapeHTML(developer.email)}</td>
                            <td>${developer.active_count || 0}</td>
                            <td>
                                ${developer.active ? "Active" : "Inactive"}
                            </td>
                        </tr>
                    `).join("") || `
                        <tr>
                            <td colspan="4">No developers registered.</td>
                        </tr>
                    `}
                </tbody>
            </table>
        </div>
    `;

    $("#content").innerHTML = content;

    $("#createOrderButton")?.addEventListener("click", orderModal);

    bindOrderButtons();
    bindDashboardInteractions();
}


/* ============================================================
   12. AUTOMATIC DASHBOARD REFRESH
   ============================================================ */

function startDashboardRefresh() {
    stopDashboardRefresh();

    if (!["dashboard", "my-work"].includes(state.activePage)) {
        return;
    }

    state.dashboardTimer = setInterval(async () => {
        if (
            document.hidden ||
            state.currentModal ||
            state.dashboardLoading
        ) {
            return;
        }

        state.dashboardLoading = true;

        try {
            if (state.activePage === "dashboard") {
                await dashboard();
            }

            if (state.activePage === "my-work") {
                await myWork();
            }

        } catch (error) {
            console.error("Dashboard refresh failed:", error);
        } finally {
            state.dashboardLoading = false;
        }

    }, CONFIG.dashboardRefreshInterval);
}

function stopDashboardRefresh() {
    if (state.dashboardTimer) {
        clearInterval(state.dashboardTimer);
        state.dashboardTimer = null;
    }
}


/* ============================================================
   13. ORDER MANAGEMENT
   ============================================================ */

async function orders(filters = {}) {
    const rows = await api(CONFIG.endpoints.orders);
    const developers = await api(CONFIG.endpoints.developers);

    const selectedStatus = filters.status || "";
    const selectedDeveloper = filters.developer_id || "";
    const selectedPriority = filters.priority || "";
    const selectedPayment = filters.payment_status || "";
    const overdueOnly = Boolean(filters.overdue);

    $("#content").innerHTML = `
        ${renderSectionHeading(
            "Customer orders",
            `${rows.length} registered order(s)`,
            '<button class="primary" id="createOrderButton" type="button">+ Create order</button>'
        )}

        <div class="toolbar">
            <input
                type="search"
                id="orderSearch"
                placeholder="Search by customer, order or project..."
                aria-label="Search customer orders"
            >

            <select id="statusFilter" aria-label="Filter by status">
                <option value="">All statuses</option>
                ${CONFIG.statuses.map(status => `
                    <option value="${status}" ${selectedStatus === status ? "selected" : ""}>
                        ${formatTitle(status)}
                    </option>
                `).join("")}
            </select>

            <select id="priorityFilter" aria-label="Filter by priority">
                <option value="">All priorities</option>
                ${CONFIG.priorities.map(priority => `
                    <option value="${priority}" ${selectedPriority === priority ? "selected" : ""}>
                        ${formatTitle(priority)}
                    </option>
                `).join("")}
            </select>

            <select id="developerFilter" aria-label="Filter by developer">
                <option value="">All developers</option>
                <option value="unassigned" ${selectedDeveloper === "unassigned" ? "selected" : ""}>
                    Unassigned
                </option>
                ${developers.map(developer => `
                    <option value="${escapeHTML(developer.id)}" ${String(selectedDeveloper) === String(developer.id) ? "selected" : ""}>
                        ${escapeHTML(developer.name)}
                    </option>
                `).join("")}
            </select>

            <select id="paymentFilter" aria-label="Filter by payment status">
                <option value="">All payment statuses</option>
                ${CONFIG.paymentStatuses.map(status => `
                    <option value="${status}" ${selectedPayment === status ? "selected" : ""}>
                        ${formatTitle(status)}
                    </option>
                `).join("")}
            </select>

            <label class="filter-checkbox">
                <input type="checkbox" id="overdueFilter" ${overdueOnly ? "checked" : ""}>
                Overdue only
            </label>

            <button class="secondary" id="clearOrderFilters" type="button">
                Clear filters
            </button>
        </div>

        <div id="orderResults">
            ${renderOrderTable(rows, true)}
        </div>
    `;

    $("#createOrderButton")?.addEventListener("click", orderModal);

    const search = $("#orderSearch");
    const statusFilter = $("#statusFilter");
    const priorityFilter = $("#priorityFilter");
    const developerFilter = $("#developerFilter");
    const paymentFilter = $("#paymentFilter");
    const overdueFilter = $("#overdueFilter");

    function filterOrders() {
        const query = search.value.trim().toLowerCase();
        const status = statusFilter.value;
        const priority = priorityFilter.value;
        const developerId = developerFilter.value;
        const paymentStatus = paymentFilter.value;
        const onlyOverdue = overdueFilter.checked;

        const filtered = rows.filter(order => {
            const searchable = [
                order.order_code,
                order.customer_name,
                order.project_title,
                order.developer_name,
                order.customer_email,
                order.customer_phone
            ].join(" ").toLowerCase();

            const assignedDeveloper = String(
                order.assigned_to ?? order.developer_id ?? ""
            );

            const matchesDeveloper =
                !developerId ||
                (developerId === "unassigned"
                    ? !assignedDeveloper
                    : assignedDeveloper === String(developerId));

            return (
                searchable.includes(query) &&
                (!status || order.status === status) &&
                (!priority || order.priority === priority) &&
                matchesDeveloper &&
                (!paymentStatus || order.payment_status === paymentStatus) &&
                (!onlyOverdue || isOverdue(order.deadline, order.status))
            );
        });

        $("#orderResults").innerHTML = filtered.length
            ? renderOrderTable(filtered, true)
            : renderEmptyState(
                status ? `No ${formatTitle(status).toLowerCase()} projects yet` : "No matching orders",
                status === "completed"
                    ? "You haven't completed any projects yet. Completed projects will appear here once their status is updated."
                    : status === "in_progress"
                        ? "There are currently no projects in progress."
                        : status === "review"
                            ? "There are currently no projects awaiting review."
                            : "No orders match the selected filters."
            );
        bindOrderButtons($("#orderResults"));
    }

    [
        search,
        statusFilter,
        priorityFilter,
        developerFilter,
        paymentFilter,
        overdueFilter
    ].forEach(control => {
        control.addEventListener(
            control === search ? "input" : "change",
            filterOrders
        );
    });

    $("#clearOrderFilters").addEventListener("click", () => {
        search.value = "";
        statusFilter.value = "";
        priorityFilter.value = "";
        developerFilter.value = "";
        paymentFilter.value = "";
        overdueFilter.checked = false;
        state.orderFilters = {};
        filterOrders();
    });

    bindOrderButtons();
    filterOrders();
}


async function archivedOrders() {
    const rows = await api("/api/admin/archived-orders");
    $("#content").innerHTML = `
        ${renderSectionHeading("Archived orders", "Archived records are retained for audit and can be restored.")}
        ${rows.length ? `<div class="panel table-panel"><table class="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Project</th><th>Archived</th><th>Action</th></tr></thead>
            <tbody>${rows.map(order => `<tr>
                <td><strong>${escapeHTML(order.order_code)}</strong></td>
                <td>${escapeHTML(order.customer_name)}</td>
                <td>${escapeHTML(order.project_title)}</td>
                <td>${escapeHTML(formatDateTime(order.archived_at))}</td>
                <td><button class="secondary" type="button" data-restore-order="${order.id}">Restore</button></td>
            </tr>`).join("")}</tbody>
        </table></div>` : renderEmptyState("Archive is empty", "Orders you archive will appear here.", "▣")}
    `;
    $$("[data-restore-order]").forEach(button => button.addEventListener("click", async () => {
        try {
            await api(`/api/admin/orders/${button.dataset.restoreOrder}/restore`, { method: "POST", body: JSON.stringify({}) });
            showToast("Order restored.");
            await archivedOrders();
        } catch (error) { showToast(error.message, "error"); }
    }));
}

/* ============================================================
   14. DEVELOPER MANAGEMENT
   ============================================================ */

async function developers() {
    const rows = await api(CONFIG.endpoints.developers);

    $("#content").innerHTML = `
        ${renderSectionHeading(
            "Developer accounts",
            "Manage your development team",
            '<button class="primary" id="addDeveloperButton">+ Add developer</button>'
        )}

        <div class="panel table-panel">
            <table class="table">
                <thead>
                    <tr>
                        <th>Developer</th>
                        <th>Email</th>
                        <th>Account status</th>
                        <th>Action</th>
                    </tr>
                </thead>

                <tbody>
                    ${rows.map(developer => `
                        <tr>
                            <td>
                                <div class="developer-cell">
                                    <span class="user-avatar">
                                        ${escapeHTML(getInitials(developer.name))}
                                    </span>
                                    <strong>${escapeHTML(developer.name)}</strong>
                                </div>
                            </td>
                            <td class="email-cell">${escapeHTML(developer.email)}</td>

                            <td>
                                ${developer.active
                                    ? renderStatusBadge("completed")
                                    : renderStatusBadge("cancelled")
                                }
                            </td>

                            <td>
                                <button
                                    class="secondary"
                                    data-toggle-developer="${developer.id}"
                                    data-active="${developer.active ? 0 : 1}"
                                >
                                    ${developer.active ? "Deactivate" : "Activate"}
                                </button>
                            </td>
                        </tr>
                    `).join("") || `
                        <tr>
                            <td colspan="4">No developer accounts found.</td>
                        </tr>
                    `}
                </tbody>
            </table>
        </div>
    `;

    $("#addDeveloperButton").addEventListener("click", developerModal);

    $$("[data-toggle-developer]").forEach(button => {
        button.addEventListener("click", async () => {
            const developerId = button.dataset.toggleDeveloper;

            try {
                await api(`/api/admin/developers/${developerId}`, {
                    method: "PATCH",
                    body: JSON.stringify({
                        active: Number(button.dataset.active)
                    })
                });

                showToast("Developer account updated.");

                await developers();

            } catch (error) {
                showToast(error.message, "error");
            }
        });
    });
}


/* ============================================================
   15. ACTIVITY LOG
   ============================================================ */

async function activity() {
    const rows = await api(CONFIG.endpoints.activity);

    $("#content").innerHTML = `
        ${renderSectionHeading(
            "Activity history",
            "A record of actions across ZafariFlow"
        )}

        <div class="panel table-panel">
            <table class="table">
                <thead>
                    <tr>
                        <th>Date and time</th>
                        <th>Order</th>
                        <th>Person</th>
                        <th>Action</th>
                        <th>Details</th>
                    </tr>
                </thead>

                <tbody>
                    ${rows.map(entry => `
                        <tr>
                            <td>${escapeHTML(formatDateTime(entry.created_at))}</td>
                            <td>${escapeHTML(entry.order_code || "—")}</td>
                            <td>${escapeHTML(entry.actor_name || "System")}</td>
                            <td>
                                <strong>${escapeHTML(formatTitle(entry.action))}</strong>
                            </td>
                            <td>${escapeHTML(entry.details)}</td>
                        </tr>
                    `).join("") || `
                        <tr>
                            <td colspan="5">No activity recorded yet.</td>
                        </tr>
                    `}
                </tbody>
            </table>
        </div>
    `;
}


/* ============================================================
   16. DEVELOPER WORKSPACE
   ============================================================ */

async function myWork() {
    const rows = await api(CONFIG.endpoints.developerOrders);
    const counts = {
        assigned: rows.filter(o => o.status === "assigned" || o.status === "new").length,
        inProgress: rows.filter(o => o.status === "in_progress").length,
        review: rows.filter(o => o.status === "review").length,
        changes: rows.filter(o => o.status === "changes_requested").length,
        completed: rows.filter(o => o.status === "completed").length
    };
    const overdue = rows.filter(order => isOverdue(order.deadline, order.status));
    const total = rows.length || 1;
    const segments = [
        { status: "in_progress", label: "In progress", value: counts.inProgress, color: "#315B86" },
        { status: "assigned", label: "Assigned", value: counts.assigned, color: "#D4AF37" },
        { status: "review", label: "Awaiting review", value: counts.review, color: "#16845B" },
        { status: "changes_requested", label: "Changes requested", value: counts.changes, color: "#C0392B" },
        { status: "completed", label: "Completed", value: counts.completed, color: "#7A8797" }
    ];
    let cursor = 0;
    const stops = segments.map(item => {
        const from = cursor;
        cursor += item.value / total * 100;
        return `${item.color} ${from}% ${cursor}%`;
    }).join(", ");

    $("#content").innerHTML = `
        <section class="welcome-banner developer-welcome">
            <div class="welcome-content">
                <span class="eyebrow">DEVELOPMENT WORKSPACE</span>
                <h2>Hello, ${escapeHTML(state.currentUser.name.split(" ")[0])}.</h2>
                <p>Your work, priorities and deadlines — all in one place.</p>
            </div>
            <div class="welcome-brand"><img src="/assets/images/zafaritech-logo-white.png" alt="ZafariTech logo"></div>
        </section>

        <section class="dashboard-stats developer-stats">
            ${renderDashboardStat("Assigned projects", rows.length, "▤", "All projects assigned to you", "developer_all")}
            ${renderDashboardStat("In progress", counts.inProgress, "◷", "Projects you are developing", "in_progress")}
            ${renderDashboardStat("Awaiting review", counts.review, "✓", "Submitted for approval", "review")}
            ${renderDashboardStat("Changes requested", counts.changes, "↻", "Projects needing your attention", "changes_requested")}
        </section>

        ${overdue.length ? `<div class="alert-card alert-warning"><strong>${overdue.length} overdue project(s)</strong><span>Review your deadlines and update your progress.</span></div>` : ""}

        <section class="dashboard-grid developer-analytics">
            <article class="panel chart-panel">
                ${renderSectionHeading("Your project mix", "Select a segment to filter your work")}
                <div class="donut-layout">
                    <div class="donut-chart" role="img" aria-label="Project distribution" style="background:conic-gradient(${stops || "#E7EBF0 0 100%"})">
                        <div class="donut-hole"><strong>${rows.length}</strong><small>PROJECTS</small></div>
                    </div>
                    <div class="donut-legend">
                        ${segments.map(item => `<button class="legend-button" type="button" data-mywork-filter="${item.status}">
                            <span class="legend-dot" style="--legend-color:${item.color}"></span>
                            <span>${item.label}</span><strong>${item.value}</strong>
                        </button>`).join("")}
                    </div>
                </div>
            </article>
            <article class="panel chart-panel">
                ${renderSectionHeading("Deadlines", "Your upcoming workload")}
                ${renderDeadlineSummary(rows)}
            </article>
        </section>

        <section class="panel project-list-panel">
            <div class="section-head"><div><h2 id="myProjectsHeading">Your assigned projects</h2><p class="muted">Open a project to view requirements and submit progress.</p></div>
            <button class="secondary" id="resetMyWorkFilter" type="button">Show all</button></div>
            <div id="myWorkResults">${renderOrderTable(rows, false)}</div>
        </section>
    `;
    bindOrderButtons();
    const filter = status => {
        const filtered = status === "developer_all" ? rows : rows.filter(order =>
            status === "assigned" ? ["new","assigned"].includes(order.status) : order.status === status
        );
        $("#myProjectsHeading").textContent = status === "developer_all" ? "Your assigned projects" : `${formatTitle(status)} projects · ${filtered.length}`;
        $("#myWorkResults").innerHTML = filtered.length
            ? renderOrderTable(filtered, false)
            : renderEmptyState(
                status === "completed" ? "You haven't completed any projects yet"
                    : status === "in_progress" ? "You currently have no projects in progress"
                    : status === "review" ? "You have no projects awaiting review"
                    : status === "changes_requested" ? "No projects have changes requested"
                    : status === "assigned" ? "You have no newly assigned projects"
                    : "You don't have any projects assigned yet",
                status === "completed" ? "Completed projects will appear here once you finish and submit your work."
                    : status === "in_progress" ? "Projects you are actively developing will appear here."
                    : status === "review" ? "Projects submitted for approval will appear here."
                    : status === "changes_requested" ? "Projects returned for updates will appear here."
                    : status === "assigned" ? "New projects assigned to you will appear here."
                    : "When an administrator assigns a project to you, it will appear here."
            );
        bindOrderButtons($("#myWorkResults"));
        $("#myProjectsHeading").scrollIntoView({ behavior: "smooth", block: "center" });
    };
    $$("[data-dashboard-status]").forEach(el => {
        const run = event => {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            filter(el.dataset.dashboardStatus);
        };
        el.addEventListener("click", run);
        el.addEventListener("keydown", e => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                run(e);
            }
        });
    });
    $$("[data-mywork-filter]").forEach(el => el.addEventListener("click", () => filter(el.dataset.myworkFilter)));
    $("#resetMyWorkFilter").addEventListener("click", () => filter("developer_all"));
}

function renderDeadlineSummary(rows) {
    const upcoming = rows.filter(o => o.deadline && !["completed","cancelled"].includes(o.status))
        .sort((a,b) => String(a.deadline).localeCompare(String(b.deadline))).slice(0,4);
    if (!upcoming.length) return renderEmptyState("No upcoming deadlines", "Your active projects will appear here.", "◷");
    return `<div class="deadline-list">${upcoming.map(o => `<div class="deadline-row">
        <span class="deadline-date">${escapeHTML(formatDate(o.deadline))}</span>
        <span class="deadline-project">${escapeHTML(o.project_title)}</span>
        ${isOverdue(o.deadline,o.status) ? '<span class="deadline-tag overdue-tag">Overdue</span>' : `<span class="deadline-tag">${escapeHTML(formatTitle(o.status))}</span>`}
    </div>`).join("")}</div>`;
}

/* ============================================================
   17. MODAL MANAGEMENT
   ============================================================ */

/* ============================================================
   PERSONAL PROFILE
   ============================================================ */
async function profilePage() {
    const { user } = await api(CONFIG.endpoints.profile);
    state.currentUser = { ...state.currentUser, ...user };
    renderUserProfile();
    const avatar = user.profile_image
        ? `<img class="profile-photo-large" src="${escapeHTML(user.profile_image)}" alt="Profile picture">`
        : `<div class="profile-photo-large profile-initials">${escapeHTML(getInitials(user.name))}</div>`;

    $("#content").innerHTML = `
        <section class="profile-hero">
            <div>${avatar}</div>
            <div class="profile-hero-copy">
                <span class="eyebrow">YOUR ACCOUNT</span>
                <h2>${escapeHTML(user.name)}</h2>
                <p>${escapeHTML(formatTitle(user.role))} · ${escapeHTML(user.email)}</p>
            </div>
        </section>
        <section class="panel profile-panel">
            <div class="section-head"><div><h2>Personal details</h2><p class="muted">Keep your team profile up to date.</p></div></div>
            <form id="profileForm">
                <div class="form-grid">
                    <label>Full name<input name="name" value="${escapeHTML(user.name)}" required maxlength="100"></label>
                    <label>Email address<input value="${escapeHTML(user.email)}" disabled></label>
                    <label class="wide">About me<textarea name="bio" rows="3" maxlength="500" placeholder="A short introduction...">${escapeHTML(user.bio || "")}</textarea></label>
                    <label class="wide">Profile picture<input type="file" id="profilePhoto" accept="image/png,image/jpeg,image/webp"><small>PNG, JPG or WebP · Maximum 5 MB</small></label>
                </div>
                <div class="modal-actions"><button class="primary" type="submit">Save profile</button></div>
            </form>
            <hr class="profile-divider">
            <h3>Change password</h3>
            <form id="passwordForm">
                <div class="form-grid">
                    <label>Current password<input name="currentPassword" type="password" autocomplete="current-password" required></label>
                    <label>New password<input name="newPassword" type="password" minlength="12" autocomplete="new-password" required></label>
                </div>
                <div class="modal-actions"><button class="secondary" type="submit">Update password</button></div>
            </form>
        </section>
    `;

    $("#profileForm").addEventListener("submit", async event => {
        event.preventDefault();
        const button = $("button[type=submit]", event.currentTarget);
        const payload = Object.fromEntries(new FormData(event.currentTarget));
        const file = $("#profilePhoto").files[0];
        if (file) {
            if (file.size > 5 * 1024 * 1024) return showToast("Choose an image that is 5 MB or smaller.", "error");
            payload.imageData = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(file);
            });
        }
        setButtonLoading(button, true, "Saving...");
        try {
            const result = await api(CONFIG.endpoints.profile, { method: "PATCH", body: JSON.stringify(payload) });
            state.currentUser = { ...state.currentUser, ...result.user };
            renderUserProfile();
            showToast("Profile updated.");
            await profilePage();
        } catch (error) { showToast(error.message, "error"); }
        finally { setButtonLoading(button, false); }
    });

    $("#passwordForm").addEventListener("submit", async event => {
        event.preventDefault();
        const button = $("button[type=submit]", event.currentTarget);
        const payload = Object.fromEntries(new FormData(event.currentTarget));
        setButtonLoading(button, true, "Updating...");
        try {
            await api("/api/profile/password", { method: "POST", body: JSON.stringify(payload) });
            event.currentTarget.reset();
            showToast("Password updated successfully.");
        } catch (error) { showToast(error.message, "error"); }
        finally { setButtonLoading(button, false); }
    });
}


function createModal(content, size = "default") {
    closeModal();

    const wrapper = document.createElement("div");

    wrapper.className = "modal-backdrop";

    wrapper.innerHTML = `
        <section class="modal ${size === "large" ? "modal-large" : ""}">
            ${content}
        </section>
    `;

    document.body.append(wrapper);

    state.currentModal = wrapper;

    wrapper.addEventListener("click", event => {
        if (event.target === wrapper) {
            closeModal();
        }
    });

    $$("[data-close]", wrapper).forEach(button => {
        button.addEventListener("click", closeModal);
    });

    return wrapper;
}

function closeModal() {
    if (state.currentModal) {
        state.currentModal.remove();
        state.currentModal = null;
    }
}


/* ============================================================
   18. CREATE CUSTOMER ORDER
   ============================================================ */

async function orderModal() {
    try {
        const developerList = await api(CONFIG.endpoints.developers);

        const wrapper = createModal(`
            <div class="modal-head">
                <div>
                    <span class="eyebrow">ORDER MANAGEMENT</span>
                    <h2>Create customer order</h2>
                </div>

                <button class="secondary" type="button" data-close>✕</button>
            </div>

            <form id="orderForm">
                <div class="form-grid">

                    <label>
                        Customer name *
                        <input name="customer_name" required>
                    </label>

                    <label>
                        Customer email
                        <input name="customer_email" type="email">
                    </label>

                    <label>
                        Customer phone
                        <input name="customer_phone">
                    </label>

                    <label>
                        Project title *
                        <input name="project_title" required>
                    </label>

                    <label>
                        Package / service
                        <input name="package_name">
                    </label>

                    <label>
                        Amount
                        <input name="amount" type="number" min="0" step="0.01">
                    </label>

                    <label>
                        Currency
                        <select name="currency">
                            <option>USD</option>
                            <option>RWF</option>
                        </select>
                    </label>

                    <label>
                        Priority
                        <select name="priority">
                            ${CONFIG.priorities.map(priority => `
                                <option value="${priority}" ${priority === "normal" ? "selected" : ""}>
                                    ${formatTitle(priority)}
                                </option>
                            `).join("")}
                        </select>
                    </label>

                    <label>
                        Deadline
                        <input name="deadline" type="date">
                    </label>

                    <label>
                        Assign developer
                        <select name="assigned_to">
                            <option value="">Not assigned yet</option>

                            ${developerList
                                .filter(developer => developer.active)
                                .map(developer => `
                                    <option value="${developer.id}">
                                        ${escapeHTML(developer.name)}
                                    </option>
                                `).join("")}
                        </select>
                    </label>

                    <label class="wide">
                        Project requirements *
                        <textarea
                            name="description"
                            rows="5"
                            required
                        ></textarea>
                    </label>

                </div>

                <div class="modal-actions">
                    <button class="secondary" type="button" data-close>
                        Cancel
                    </button>

                    <button class="primary" type="submit">
                        Create order
                    </button>
                </div>
            </form>
        `);

        $("#orderForm", wrapper).addEventListener("submit", async event => {
            event.preventDefault();

            const button = $("button[type='submit']", event.currentTarget);

            const formData = Object.fromEntries(
                new FormData(event.currentTarget)
            );

            setButtonLoading(button, true, "Creating...");

            try {
                await api(CONFIG.endpoints.orders, {
                    method: "POST",
                    body: JSON.stringify(formData)
                });

                closeModal();

                showToast("Customer order created successfully.");

                await loadPage(state.activePage);

            } catch (error) {
                showToast(error.message, "error");
            } finally {
                setButtonLoading(button, false);
            }
        });

    } catch (error) {
        showToast(error.message, "error");
    }
}


/* ============================================================
   19. CREATE DEVELOPER ACCOUNT
   ============================================================ */

async function developerModal() {
    const wrapper = createModal(`
        <div class="modal-head">
            <div>
                <span class="eyebrow">TEAM MANAGEMENT</span>
                <h2>Add developer</h2>
            </div>

            <button class="secondary" type="button" data-close>✕</button>
        </div>

        <form id="developerForm">

            <label>
                Full name
                <input name="name" required>
            </label>

            <label>
                Email address
                <input name="email" type="email" required>
            </label>

            <label>
                Temporary password
                <input
                    name="password"
                    type="password"
                    minlength="10"
                    autocomplete="new-password"
                    required
                >
            </label>

            <p class="muted">
                Share temporary credentials securely.
                A password-change process is required before wider deployment.
            </p>

            <div class="modal-actions">
                <button class="secondary" type="button" data-close>
                    Cancel
                </button>

                <button class="primary" type="submit">
                    Create account
                </button>
            </div>
        </form>
    `);

    $("#developerForm", wrapper).addEventListener("submit", async event => {
        event.preventDefault();

        const button = $("button[type='submit']", event.currentTarget);

        const formData = Object.fromEntries(
            new FormData(event.currentTarget)
        );

        setButtonLoading(button, true, "Creating account...");

        try {
            await api(CONFIG.endpoints.developers, {
                method: "POST",
                body: JSON.stringify(formData)
            });

            closeModal();

            showToast("Developer account created.");

            await developers();

        } catch (error) {
            showToast(error.message, "error");
        } finally {
            setButtonLoading(button, false);
        }
    });
}


/* ============================================================
   20. ORDER DETAILS
   ============================================================ */

async function openOrder(orderId) {
    try {
        const isAdmin = state.currentUser.role === "admin";

        const endpoint = isAdmin
            ? `/api/admin/orders/${orderId}`
            : `/api/developer/orders/${orderId}`;

        const data = await api(endpoint);

        const order = data.order;

        if (!order) {
            throw new Error("Order details could not be found.");
        }

        const developers = isAdmin
            ? await api(CONFIG.endpoints.developers)
            : [];

        const controls = isAdmin
            ? renderAdminOrderControls(order, developers)
            : renderDeveloperOrderControls();

        const wrapper = createModal(`
            <div class="modal-head">
                <div>
                    <span class="eyebrow">${escapeHTML(order.order_code)}</span>
                    <h2>${escapeHTML(order.project_title)}</h2>
                </div>

                <button class="secondary" type="button" data-close>✕</button>
            </div>

            <div class="detail-grid">

                <div class="detail-item">
                    <small>Customer</small>
                    <strong>${escapeHTML(order.customer_name)}</strong>
                </div>

                <div class="detail-item">
                    <small>Status</small>
                    ${renderStatusBadge(order.status)}
                </div>

                <div class="detail-item">
                    <small>Priority</small>
                    ${renderStatusBadge(order.priority)}
                </div>

                <div class="detail-item">
                    <small>Deadline</small>
                    <strong>${escapeHTML(formatDate(order.deadline))}</strong>
                </div>

            </div>

            <section class="order-description">
                <h3>Project requirements</h3>
                <p>${escapeHTML(order.description)}</p>
            </section>

            ${controls}
            ${isAdmin ? `<div class="archive-order-row"><button class="danger-button" id="archiveOrderButton" type="button">Archive order</button><small>Archived orders are hidden from active workspaces but retained in the database.</small></div>` : ""}

            <section class="order-history">
                <h3>Updates and activity</h3>

                ${renderOrderHistory(data, order)}
            </section>
        `, "large");

        if (isAdmin) {
            bindAdminOrderForm(wrapper, orderId);
            $("#archiveOrderButton", wrapper)?.addEventListener("click", async () => {
                if (!confirm("Archive this order? It will be removed from active order lists but retained for records.")) return;
                try {
                    await api(`/api/admin/orders/${orderId}/archive`, { method: "POST", body: JSON.stringify({}) });
                    closeModal();
                    showToast("Order archived.");
                    await loadPage(state.activePage);
                } catch (error) { showToast(error.message, "error"); }
            });
        } else {
            bindDeveloperOrderForm(wrapper, orderId);
        }

    } catch (error) {
        console.error("Unable to open order:", error);
        showToast(error.message, "error");
    }
}


/* ============================================================
   21. ADMIN ORDER CONTROLS
   ============================================================ */

function renderAdminOrderControls(order, developers) {
    return `
        <section class="order-controls">
            <h3>Order management</h3>

            <form id="adminUpdateForm">
                <div class="form-grid">

                    <label>
                        Assigned developer
                        <select name="assigned_to">
                            <option value="">Unassigned</option>

                            ${developers.map(developer => `
                                <option
                                    value="${developer.id}"
                                    ${order.assigned_to === developer.id ? "selected" : ""}
                                    ${!developer.active ? "disabled" : ""}
                                >
                                    ${escapeHTML(developer.name)}
                                    ${developer.active ? "" : " (inactive)"}
                                </option>
                            `).join("")}
                        </select>
                    </label>

                    <label>
                        Project status
                        <select name="status">
                            ${CONFIG.statuses.map(status => `
                                <option
                                    value="${status}"
                                    ${order.status === status ? "selected" : ""}
                                >
                                    ${formatTitle(status)}
                                </option>
                            `).join("")}
                        </select>
                    </label>

                    <label>
                        Priority
                        <select name="priority">
                            ${CONFIG.priorities.map(priority => `
                                <option
                                    value="${priority}"
                                    ${order.priority === priority ? "selected" : ""}
                                >
                                    ${formatTitle(priority)}
                                </option>
                            `).join("")}
                        </select>
                    </label>

                    <label>
                        Deadline
                        <input
                            type="date"
                            name="deadline"
                            value="${escapeHTML(order.deadline || "")}"
                        >
                    </label>

                    <label>
                        Payment status
                        <select name="payment_status">
                            ${CONFIG.paymentStatuses.map(status => `
                                <option
                                    value="${status}"
                                    ${order.payment_status === status ? "selected" : ""}
                                >
                                    ${formatTitle(status)}
                                </option>
                            `).join("")}
                        </select>
                    </label>

                    <label>
                        Customer accepted
                        <select name="customer_accepted">
                            <option value="0" ${!order.customer_accepted ? "selected" : ""}>
                                No
                            </option>

                            <option value="1" ${order.customer_accepted ? "selected" : ""}>
                                Yes
                            </option>
                        </select>
                    </label>

                </div>

                <div class="modal-actions">
                    <button class="primary" type="submit">
                        Save changes
                    </button>
                </div>
            </form>
        </section>
    `;
}

function bindAdminOrderForm(wrapper, orderId) {
    $("#adminUpdateForm", wrapper).addEventListener("submit", async event => {
        event.preventDefault();

        const button = $("button[type='submit']", event.currentTarget);

        const formData = Object.fromEntries(
            new FormData(event.currentTarget)
        );

        formData.assigned_to = formData.assigned_to || null;
        formData.customer_accepted = Number(formData.customer_accepted);

        setButtonLoading(button, true, "Saving...");

        try {
            await api(`/api/admin/orders/${orderId}`, {
                method: "PATCH",
                body: JSON.stringify(formData)
            });

            closeModal();

            showToast("Order updated successfully.");

            await loadPage(state.activePage);

        } catch (error) {
            showToast(error.message, "error");
        } finally {
            setButtonLoading(button, false);
        }
    });
}


/* ============================================================
   22. DEVELOPER PROJECT CONTROLS
   ============================================================ */

function renderDeveloperOrderControls() {
    return `
        <section class="order-controls">
            <h3>Project progress</h3>

            <form id="progressForm">

                <label>
                    Progress update
                    <textarea
                        name="message"
                        rows="4"
                        placeholder="Describe what you have completed..."
                        required
                    ></textarea>
                </label>

                <label>
                    Completion percentage
                    <output id="progressValue">0%</output>

                    <input
                        type="range"
                        name="progress"
                        id="progressRange"
                        min="0"
                        max="100"
                        value="0"
                    >
                </label>

                <div class="modal-actions">
                    <button
                        class="secondary"
                        type="button"
                        id="markInProgress"
                    >
                        Mark In Progress
                    </button>

                    <button class="primary" type="submit">
                        Submit update
                    </button>
                </div>
            </form>

            <div class="modal-actions">
                <button
                    class="gold"
                    type="button"
                    id="submitForReview"
                >
                    Submit for review
                </button>
            </div>
        </section>
    `;
}

function bindDeveloperOrderForm(wrapper, orderId) {
    const range = $("#progressRange", wrapper);
    const output = $("#progressValue", wrapper);

    range.addEventListener("input", () => {
        output.textContent = `${range.value}%`;
    });

    $("#progressForm", wrapper).addEventListener("submit", async event => {
        event.preventDefault();

        const formData = Object.fromEntries(
            new FormData(event.currentTarget)
        );

        try {
            await api(`/api/developer/orders/${orderId}/updates`, {
                method: "POST",
                body: JSON.stringify(formData)
            });

            showToast("Progress update submitted.");

            await openOrder(orderId);

        } catch (error) {
            showToast(error.message, "error");
        }
    });

    $("#markInProgress", wrapper).addEventListener("click", () => {
        updateDeveloperStatus(orderId, "in_progress");
    });

    $("#submitForReview", wrapper).addEventListener("click", () => {
        updateDeveloperStatus(orderId, "review");
    });
}

async function updateDeveloperStatus(orderId, status) {
    try {
        await api(`/api/developer/orders/${orderId}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status })
        });

        showToast(`Project marked as ${formatTitle(status)}.`);

        await openOrder(orderId);

    } catch (error) {
        showToast(error.message, "error");
    }
}


/* ============================================================
   23. PROJECT HISTORY
   ============================================================ */

function renderOrderHistory(data, order) {
    const updates = (data.updates || []).map(update => ({
        type: "update",
        date: update.created_at,
        title: `${update.user_name || "Team member"} · ${update.progress}%`,
        message: update.message
    }));

    const activities = (data.activity || []).map(entry => ({
        type: "activity",
        date: entry.created_at,
        title: formatTitle(entry.action),
        message: entry.details
    }));

    const history = [...updates, ...activities].sort((a, b) => {
        return new Date(b.date) - new Date(a.date);
    });

    if (!history.length) {
        return renderEmptyState(
            "No activity yet",
            "Project updates and changes will appear here.",
            "◷"
        );
    }

    return `
        <div class="timeline">
            ${history.map(item => `
                <article class="timeline-item">
                    <span class="timeline-dot"></span>

                    <div>
                        <strong>${escapeHTML(item.title)}</strong>
                        <p>${escapeHTML(item.message)}</p>
                        <small>${escapeHTML(formatDateTime(item.date))}</small>
                    </div>
                </article>
            `).join("")}
        </div>
    `;
}


/* ============================================================
   24. APPLICATION INITIALISATION
   ============================================================ */

async function initialiseApp() {
    // Remove legacy query-string credentials from the visible address bar.
    // Authentication must still be submitted with POST, never GET.
    if (window.location.search) {
        window.history.replaceState(null, "", window.location.pathname);
    }

    const loginForm = $("#loginForm");
    const logoutButton = $("#logoutBtn");

    loginForm?.addEventListener("submit", handleLogin);
    logoutButton?.addEventListener("click", handleLogout);

    try {
        const tokenResponse = await fetch(CONFIG.endpoints.csrf, {
            credentials: "same-origin"
        });

        if (!tokenResponse.ok) {
            throw new Error("Unable to initialise session.");
        }

        const tokenData = await tokenResponse.json();

        state.csrfToken = tokenData.csrfToken;

        const userData = await api(CONFIG.endpoints.me);

        state.currentUser = userData.user;
        state.csrfToken = userData.csrfToken;

        showApplication();

    } catch (error) {
        console.info("No active session. Showing login page.");

        state.currentUser = null;

        showLogin();
    }
}



/* ============================================================
   AGENT PORTAL AND ADMIN AGENT MANAGEMENT
   ============================================================ */

function money(value, currency = "USD") {
    return new Intl.NumberFormat("en", { style: "currency", currency }).format(Number(value || 0));
}

function simpleTable(headers, rows, emptyText = "Nothing to display yet.") {
    if (!rows.length) return `<div class="empty-state"><h3>${escapeHTML(emptyText)}</h3></div>`;
    return `<div class="table-panel"><table class="table"><thead><tr>${headers.map(h => `<th>${escapeHTML(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

async function agentDashboardPage() {
    const data = await api(CONFIG.endpoints.agentDashboard);
    const referral = data.referrals || {};
    const commission = data.commissions || {};
    $("#content").innerHTML = `
      <section class="welcome-banner agent-welcome-banner">
        <div class="welcome-content"><span class="eyebrow">ZAFARIFLOW AGENT PORTAL</span>
          <h2>Welcome, ${escapeHTML(state.currentUser.name.split(" ")[0])}.</h2>
          <p>Track your referrals and follow your commission progress.</p>
        </div>
        <div class="agent-welcome-code">
          <span class="agent-welcome-code-label">YOUR UNIQUE REFERRAL CODE</span>
          <strong>${escapeHTML(data.profile?.referral_code || "Not assigned")}</strong>
          <small>Share this code with your customers</small>
        </div>
        <div class="welcome-brand"><img src="/assets/images/zafaritech-logo-white.png" alt="ZafariTech logo"></div>
      </section>
      <section class="dashboard-stats">
        ${renderDashboardStat("Total referrals", referral.total || 0, "♙", "All referrals you've submitted", "agent_referrals_all")}
        ${renderDashboardStat("Qualified referrals", referral.qualified || 0, "✓", "Referrals approved by the team", "agent_referrals_qualified")}
        ${renderDashboardStat("Earned commission", money(commission.earned), "$", "Earned after full payment; awaiting payout", "agent_commission_earned")}
        ${renderDashboardStat("Paid commission", money(commission.paid), "↗", "Commission already paid to you", "agent_commission_paid")}
      </section>
      <section class="agent-info-grid">
        <article class="panel agent-info-card">
          <span class="eyebrow">SHARING YOUR CODE</span>
          <h2>How to use your referral code</h2>
          <p class="muted">Share the code displayed in your welcome banner whenever you introduce a new customer to ZafariTech. Make sure the team records your code with the referral.</p>
        </article>
        <article class="panel agent-info-card">
          <span class="eyebrow">YOUR COMMISSION</span>
          <h2>How commissions work</h2>
          <p class="muted">You earn a fixed USD $35 commission for each successful referral. Commission is recorded only after the customer pays the full order amount. Partial payments and deposits do not qualify.</p>
        </article>
      </section>
      <section class="panel" id="agentDashboardDetails" hidden></section>`;
    $$("[data-dashboard-status^='agent_']").forEach(card => {
      const openDetails = async () => {
        const detail = $("#agentDashboardDetails");
        const key = card.dataset.dashboardStatus;
        detail.hidden = false;
        if (key.startsWith("agent_referrals")) {
          const rows = await api(CONFIG.endpoints.agentReferrals);
          const filtered = key.endsWith("qualified") ? rows.filter(r => r.status === "qualified") : rows;
          const title = key.endsWith("qualified") ? "Qualified referrals" : "Your referrals";
          const body = filtered.length ? simpleTable(
            ["Customer", "Requirement", "Status", "Order", "Submitted"],
            filtered.map(r => `<tr><td class="person-cell"><strong>${escapeHTML(r.customer_name)}</strong><small>${escapeHTML(r.customer_email || r.customer_phone || "")}</small></td><td>${escapeHTML(r.business_need)}</td><td>${renderStatusBadge(r.status)}</td><td>${escapeHTML(r.order_code || "—")}</td><td>${escapeHTML(formatDateTime(r.created_at))}</td></tr>`),
            "No matching referrals."
          ) : renderEmptyState(key.endsWith("qualified") ? "No qualified referrals yet" : "You haven't submitted any referrals yet", key.endsWith("qualified") ? "Once an administrator qualifies one of your referrals, it will appear here." : "Submit a referral to start tracking its progress.");
          detail.innerHTML = `<h2>${title}</h2>${body}`;
        } else {
          const rows = await api(CONFIG.endpoints.agentCommissions);
          const paidRows = key.endsWith("paid");
          const filtered = rows.filter(r => r.status === (paidRows ? "paid" : "earned"));
          const title = paidRows ? "Paid commissions" : "Earned commissions · Awaiting payout";
          const body = filtered.length ? simpleTable(["Order", "Customer", "Commission", "Status", "Earned", "Paid"], filtered.map(r => `<tr><td>${escapeHTML(r.order_code)}</td><td>${escapeHTML(r.customer_name)}</td><td>${money(r.amount,r.currency)}</td><td>${renderStatusBadge(r.status)}</td><td>${formatDate(r.earned_at)}</td><td>${r.paid_at ? formatDate(r.paid_at) : "—"}</td></tr>`), "No matching commissions.") : renderEmptyState(paidRows ? "No commissions have been paid yet" : "No commissions awaiting payout", paidRows ? "When an administrator records a payout, it will appear here." : "You earn USD $35 when a referred customer pays their order in full.");
          detail.innerHTML = `<h2>${title}</h2>${body}`;
        }
        detail.scrollIntoView({behavior:"smooth", block:"start"});
      };
      card.addEventListener("click", openDetails);
      card.addEventListener("keydown", e => { if(e.key==="Enter" || e.key===" "){e.preventDefault();openDetails();} });
    });
}

function agentReferralModal() {
    const wrapper = createModal(`
        <div class="modal-head">
            <div>
                <span class="eyebrow">REFERRAL SUBMISSION</span>
                <h2>Submit a referral</h2>
                <p class="muted">Only you and administrators can view this referral.</p>
            </div>
            <button class="secondary" type="button" data-close aria-label="Close">✕</button>
        </div>
        <form id="agentReferralForm" class="form-grid">
            <label>Customer name<input name="customer_name" maxlength="120" required></label>
            <label>Customer email (optional)<input name="customer_email" type="email" maxlength="254"></label>
            <label>Customer phone (optional)<input name="customer_phone" maxlength="40"></label>
            <label class="full-span">What does the customer need?<textarea name="business_need" maxlength="2000" required></textarea></label>
            <div class="modal-actions full-span">
                <button class="secondary" type="button" data-close>Cancel</button>
                <button class="primary" type="submit">Submit referral</button>
            </div>
        </form>
    `);
    $("#agentReferralForm", wrapper).addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = $("button[type='submit']", form);
        setButtonLoading(button, true, "Submitting...");
        try {
            await api(CONFIG.endpoints.agentReferrals, {
                method: "POST",
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
            });
            closeModal();
            showToast("Great work! Your referral has been submitted successfully.");
            await agentReferralsPage();
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (button.isConnected) setButtonLoading(button, false);
        }
    });
}

async function agentReferralsPage() {
    const rows = await api(CONFIG.endpoints.agentReferrals);

    const tableRows = rows.map(r => `
      <tr>
        <td class="person-cell"><strong>${escapeHTML(r.customer_name)}</strong><small>${escapeHTML(r.customer_email || r.customer_phone || "")}</small></td>
        <td>${escapeHTML(r.business_need)}</td>
        <td><span class="badge ${escapeHTML(r.status)}">${escapeHTML(formatTitle(r.status))}</span></td>
        <td>${escapeHTML(r.order_code || "—")}</td>
        <td>${escapeHTML(formatDateTime(r.created_at))}</td>
        <td><button class="secondary" type="button" data-agent-referral-timeline="${escapeHTML(r.id)}">View timeline</button></td>
      </tr>
      <tr id="agent-referral-timeline-${escapeHTML(r.id)}" class="hidden">
        <td colspan="6"><div class="referral-timeline-content muted">Loading timeline...</div></td>
      </tr>
    `);

    $("#content").innerHTML = `
      <div class="agent-referrals-layout">
      <section class="panel agent-referral-list-panel">
        <div class="section-head">
          <div><h2>My referrals</h2><p class="muted">Track the status and progress of customers you've referred.</p></div>
          <button class="primary" id="openAgentReferralModal" type="button">+ Submit a referral</button>
        </div>
        <div class="referral-count">${rows.length} ${rows.length === 1 ? "referral" : "referrals"}</div>
        ${simpleTable(["Customer","Requirement","Status","Order","Submitted","Timeline"], tableRows, "You have not submitted any referrals yet.")}
      </section>
      </div>`;

    $("#openAgentReferralModal")?.addEventListener("click", () => agentReferralModal());

    $$("[data-agent-referral-timeline]").forEach(button => {
      button.addEventListener("click", async () => {
        const id = button.dataset.agentReferralTimeline;
        const row = $(`#agent-referral-timeline-${CSS.escape(id)}`);
        if (!row) return;
        const opening = row.classList.contains("hidden");
        row.classList.toggle("hidden", !opening);
        if (!opening) return;

        const container = $(".referral-timeline-content", row);
        container.textContent = "Loading timeline...";
        try {
          const events = await api(`${CONFIG.endpoints.agentReferrals}/${id}/timeline`);
          container.innerHTML = renderReferralTimeline(events);
        } catch (error) {
          container.textContent = error.message;
        }
      });
    });
}

async function agentCommissionsPage() {
    const rows = await api(CONFIG.endpoints.agentCommissions);
    const earned = rows.filter(r => r.status === "earned").reduce((s,r) => s + Number(r.amount),0);
    const paid = rows.filter(r => r.status === "paid").reduce((s,r) => s + Number(r.amount),0);
    const tableRows = rows.map(r => `<tr><td>${escapeHTML(r.order_code)}</td><td>${escapeHTML(r.customer_name)}</td><td>${money(r.amount,r.currency)}</td><td><span class="badge ${escapeHTML(r.status)}">${escapeHTML(formatTitle(r.status))}</span></td><td>${formatDate(r.earned_at)}</td><td>${r.paid_at ? formatDate(r.paid_at) : "—"}</td></tr>`);
    $("#content").innerHTML = `<section class="dashboard-stats">
      ${renderStatCard("Earned · awaiting payout",money(earned),"$","You have earned this amount; payment is still due.")}
      ${renderStatCard("Paid",money(paid),"✓","This amount has been paid to you.")}
    </section><section class="panel"><h2>Commission history</h2>
      ${simpleTable(["Order","Customer","Commission","Status","Earned","Paid"],tableRows,"No commissions have been recorded yet.")}
    </section>`;
}

function agentModal() {
    const wrapper = createModal(`
        <div class="modal-head">
            <div>
                <span class="eyebrow">TEAM MANAGEMENT</span>
                <h2>Add agent</h2>
            </div>
            <button class="secondary" type="button" data-close>✕</button>
        </div>
        <form id="agentForm">
            <label>Full name
                <input name="name" maxlength="100" required>
            </label>
            <label>Email address
                <input name="email" type="email" maxlength="254" required>
            </label>
            <label>Temporary password
                <input name="password" type="password" minlength="12" autocomplete="new-password" required>
            </label>
            <label>Referral code (optional)
                <input name="referral_code" placeholder="Auto-generate if left blank" pattern="ZAF-SELL-[0-9]{3,6}" maxlength="15">
            </label>
            <p class="muted">Agents earn a fixed USD $35 commission for each successful referral after the customer pays in full. Share temporary credentials securely.</p>
            <div class="modal-actions">
                <button class="secondary" type="button" data-close>Cancel</button>
                <button class="primary" type="submit">Create account</button>
            </div>
        </form>
    `);
    $("#agentForm", wrapper).addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = $("button[type='submit']", form);
        setButtonLoading(button, true, "Creating account...");
        try {
            const result = await api(CONFIG.endpoints.agents, {
                method: "POST",
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
            });
            closeModal();
            showToast(`Agent created successfully. Referral code: ${result.referral_code}`);
            await adminAgentsPage();
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (button.isConnected) setButtonLoading(button, false);
        }
    });
}

async function adminAgentsPage() {
    const rows = await api(CONFIG.endpoints.agents);

    const tableRows = rows.map(a => `
      <tr>
        <td class="person-cell">
          <strong>${escapeHTML(a.name)}</strong>
          <small>${escapeHTML(a.email)}</small>
        </td>
        <td><code>${escapeHTML(a.referral_code)}</code></td>
        <td>${money(a.commission_amount || 35, "USD")}</td>
        <td>${a.referral_count}</td>
        <td>${a.active ? "Active" : "Inactive"}</td>
        <td>
          <button
            class="secondary"
            data-agent-toggle="${a.id}"
            data-active="${a.active ? 0 : 1}"
          >
            ${a.active ? "Deactivate" : "Activate"}
          </button>
          <button class="secondary" type="button" data-agent-edit="${a.id}" data-name="${escapeHTML(a.name)}" data-code="${escapeHTML(a.referral_code)}">Edit</button>
          <button class="secondary" type="button" data-agent-archive="${a.id}" data-name="${escapeHTML(a.name)}">Archive</button>
          <button class="secondary" type="button" data-agent-history="${a.id}">Code history</button>
        </td>
      </tr>
    `);

    $("#content").innerHTML = `
      ${renderSectionHeading(
        "Agent accounts",
        "Manage referral partners and their accounts",
        '<div class="agent-toolbar-actions"><button class="secondary" id="viewArchivedAgents" type="button">Archived agents</button><button class="primary" id="addAgentButton" type="button">+ Add agent</button></div>'
      )}
      <section class="panel">
        <p class="muted">Agents earn a fixed USD $35 commission for each successful referral after the customer pays the full order amount.</p>
        ${simpleTable(
          ["Agent", "Referral code", "Fixed commission", "Referrals", "Status", "Action"],
          tableRows,
          "No agent accounts created yet."
        )}
      </section>
    `;

    $("#addAgentButton")?.addEventListener("click", agentModal);
    $("#viewArchivedAgents")?.addEventListener("click", archivedAgentsPage);

    $$("[data-agent-toggle]").forEach(button => {
      button.addEventListener("click", async () => {
        try {
          await api(
            `${CONFIG.endpoints.agents}/${button.dataset.agentToggle}`,
            {
              method: "PATCH",
              body: JSON.stringify({
                active: Number(button.dataset.active)
              })
            }
          );

          showToast("Agent account updated.");
          await adminAgentsPage();

        } catch (error) {
          showToast(error.message, "error");
        }
      });
    });
    $$("[data-agent-edit]").forEach(button => button.addEventListener("click", async () => {
      const name = prompt("Agent name:", button.dataset.name); if (name === null) return;
      const referral_code = prompt("New referral code (ZAF-SELL-001):", button.dataset.code); if (referral_code === null) return;
      try { await api(`${CONFIG.endpoints.agents}/${button.dataset.agentEdit}`, { method:"PATCH", body:JSON.stringify({name,referral_code}) }); showToast("Agent updated."); await adminAgentsPage(); }
      catch (error) { showToast(error.message,"error"); }
    }));
    $$("[data-agent-archive]").forEach(button => button.addEventListener("click", async () => {
      if (!confirm(`Archive ${button.dataset.name}? Their referrals and commissions will be retained.`)) return;
      try { await api(`${CONFIG.endpoints.agents}/${button.dataset.agentArchive}`, { method:"DELETE", body:JSON.stringify({}) }); showToast("Agent archived; history retained."); await adminAgentsPage(); }
      catch (error) { showToast(error.message,"error"); }
    }));
    $$("[data-agent-history]").forEach(button => button.addEventListener("click", async () => {
      try { const history = await api(`${CONFIG.endpoints.agents}/${button.dataset.agentHistory}/referral-codes`); alert(history.map(item => `${item.referral_code} · ${item.status} · ${item.assigned_at}`).join("\n") || "No code history."); }
      catch (error) { showToast(error.message,"error"); }
    }));
}

async function archivedAgentsPage() {
    const rows = await api(`${CONFIG.endpoints.agents}/archived`);
    const tableRows = rows.map(agent => `<tr><td class="person-cell"><strong>${escapeHTML(agent.name)}</strong><small>${escapeHTML(agent.email)}</small></td><td><code>${escapeHTML(agent.referral_code || "—")}</code></td><td>${Number(agent.referral_count || 0)}</td><td>${escapeHTML(formatDateTime(agent.archived_at))}</td><td><button class="secondary" type="button" data-agent-restore="${agent.id}">Restore</button></td></tr>`);
    $("#content").innerHTML = `${renderSectionHeading("Archived agents", "Archived accounts retain their referral and commission history.", '<button class="secondary" id="backToAgents" type="button">Back to agents</button>')}<section class="panel">${simpleTable(["Agent","Last referral code","Referrals","Archived","Action"],tableRows,"No archived agents.")}</section>`;
    $("#backToAgents")?.addEventListener("click",adminAgentsPage);
    $$('[data-agent-restore]').forEach(button => button.addEventListener("click",async()=>{
      try { await api(`${CONFIG.endpoints.agents}/${button.dataset.agentRestore}/restore`,{method:"PATCH",body:JSON.stringify({})}); showToast("Agent restored as inactive."); await archivedAgentsPage(); }
      catch(error){showToast(error.message,"error");}
    }));
}

function renderReferralTimeline(events) {
    if (!Array.isArray(events) || !events.length) {
        return `<div class="empty-state"><p>No timeline events have been recorded yet.</p></div>`;
    }

    return `
      <div class="referral-timeline">
        ${events.map(event => `
          <div class="referral-timeline-item">
            <span class="referral-timeline-marker"></span>
            <div>
              <strong>${escapeHTML(formatTitle(event.event_type))}</strong>
              <p>${escapeHTML(event.description)}</p>
              <small class="muted">
                ${escapeHTML(formatDateTime(event.created_at))}
                · ${escapeHTML(event.actor_name || "System")}
              </small>
            </div>
          </div>
        `).join("")}
      </div>
    `;
}

function adminReferralModal(activeAgents) {
    const agentOptions = activeAgents.map(agent => `
        <option value="${escapeHTML(agent.id)}">${escapeHTML(agent.name)} (${escapeHTML(agent.referral_code)})</option>
    `).join("");
    const wrapper = createModal(`
        <div class="modal-head">
            <div>
                <span class="eyebrow">REFERRAL MANAGEMENT</span>
                <h2>Add a referral</h2>
                <p class="muted">Register a customer on behalf of the agent who referred them.</p>
            </div>
            <button class="secondary" type="button" data-close aria-label="Close">✕</button>
        </div>
        <form id="adminReferralForm" class="form-grid">
            <label>Referred by
                <select name="agent_id" required>
                    <option value="">Select an active agent</option>${agentOptions}
                </select>
            </label>
            <label>Customer name<input name="customer_name" maxlength="120" required></label>
            <label>Customer email (optional)<input name="customer_email" type="email" maxlength="254"></label>
            <label>Customer phone (optional)<input name="customer_phone" maxlength="40"></label>
            <label class="full-span">Customer requirement<textarea name="business_need" rows="4" maxlength="2000" required></textarea></label>
            <div class="modal-actions full-span">
                <button class="secondary" type="button" data-close>Cancel</button>
                <button class="primary" type="submit">Add referral</button>
            </div>
        </form>
    `);
    $("#adminReferralForm", wrapper).addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = $("button[type='submit']", form);
        const payload = Object.fromEntries(new FormData(form));
        payload.agent_id = Number(payload.agent_id);
        setButtonLoading(button, true, "Adding referral...");
        try {
            await api(CONFIG.endpoints.adminReferrals, { method: "POST", body: JSON.stringify(payload) });
            closeModal();
            showToast("Referral added successfully.");
            await adminReferralsPage();
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (button.isConnected) setButtonLoading(button, false);
        }
    });
}

async function adminReferralsPage() {
    const [rows, agentRows] = await Promise.all([
        api(CONFIG.endpoints.adminReferrals),
        api(CONFIG.endpoints.agents)
    ]);

    const activeAgents = agentRows.filter(agent => agent.active);
    const agentOptions = activeAgents.map(agent => `
        <option value="${escapeHTML(agent.id)}">
            ${escapeHTML(agent.name)} (${escapeHTML(agent.referral_code)})
        </option>
    `).join("");

    const tableRows = rows.map(referral => `
        <tr>
            <td class="person-cell">
                <strong>${escapeHTML(referral.customer_name)}</strong>
                <small>${escapeHTML(referral.customer_email || referral.customer_phone || "")}</small>
            </td>
            <td class="person-cell"><strong>${escapeHTML(referral.agent_name || "—")}</strong><small>${escapeHTML(referral.agent_email || "")}</small></td>
            <td>${escapeHTML(referral.business_need)}</td>
            <td><span class="badge ${escapeHTML(referral.status)}">${escapeHTML(formatTitle(referral.status))}</span></td>
            <td>${escapeHTML(referral.order_code || "—")}</td>
            <td>${escapeHTML(formatDateTime(referral.created_at))}</td>
            <td class="table-actions">
                <button class="secondary" type="button" data-admin-referral-timeline="${escapeHTML(referral.id)}">Timeline</button>
                ${referral.status === "submitted" ? `
                    <button class="secondary" type="button" data-ref-status="${escapeHTML(referral.id)}" data-status="qualified">Qualify</button>
                    <button class="secondary" type="button" data-ref-status="${escapeHTML(referral.id)}" data-status="rejected">Reject</button>
                ` : ""}
                ${["submitted", "qualified"].includes(referral.status) ? `
                    <button
                        class="primary"
                        type="button"
                        data-ref-convert="${escapeHTML(referral.id)}"
                        data-customer="${escapeHTML(referral.customer_name)}"
                        data-email="${escapeHTML(referral.customer_email || "")}"
                        data-phone="${escapeHTML(referral.customer_phone || "")}"
                        data-agent="${escapeHTML(referral.agent_name || "—")}"
                        data-requirement="${escapeHTML(referral.business_need || "")}"
                    >Convert</button>
                ` : ""}
            </td>
        </tr>
        <tr id="admin-referral-timeline-${escapeHTML(referral.id)}" class="hidden">
            <td colspan="7"><div class="referral-timeline-content muted">Open the timeline to load events.</div></td>
        </tr>
    `);

    $("#content").innerHTML = `
        <section class="panel">
            <div class="section-head">
                <div>
                    <h2>Referral management</h2>
                    <p class="muted">Register a customer on behalf of an active agent.</p>
                </div>
                <button class="primary" id="openAdminReferralModal" type="button" ${activeAgents.length ? "" : "disabled"}>+ Add referral</button>
            </div>
            ${!activeAgents.length ? `<div class="empty-state"><h3>No active agents available</h3><p>Create or activate an agent account before adding a referral.</p><button class="secondary" id="goToAgentManagement" type="button">Manage agents</button></div>` : ""}
        </section>

        <section class="panel">
            <div class="section-head">
                <div><h2>All agent referrals</h2><p class="muted">Review referrals submitted by agents or registered by administrators.</p></div>
                <span class="muted">${rows.length} referral(s)</span>
            </div>
            ${simpleTable(
                ["Customer", "Agent", "Requirement", "Status", "Order", "Submitted", "Actions"],
                tableRows,
                "No referrals have been submitted yet."
            )}
        </section>
    `;

    $("#openAdminReferralModal")?.addEventListener("click", () => adminReferralModal(activeAgents));
    $("#goToAgentManagement")?.addEventListener("click", () => loadPage("agents"));

    $$("[data-admin-referral-timeline]").forEach(button => {
        button.addEventListener("click", async () => {
            const id = button.dataset.adminReferralTimeline;
            const row = $(`#admin-referral-timeline-${CSS.escape(id)}`);
            if (!row) return;
            const opening = row.classList.contains("hidden");
            row.classList.toggle("hidden", !opening);
            if (!opening) return;

            const container = $(".referral-timeline-content", row);
            container.textContent = "Loading timeline...";
            try {
                const events = await api(`${CONFIG.endpoints.adminReferrals}/${id}/timeline`);
                container.innerHTML = renderReferralTimeline(events);
            } catch (error) {
                container.textContent = error.message;
            }
        });
    });

    $$("[data-ref-status]").forEach(button => {
        button.addEventListener("click", async () => {
            try {
                await api(`${CONFIG.endpoints.adminReferrals}/${button.dataset.refStatus}/status`, {
                    method: "PATCH",
                    body: JSON.stringify({ status: button.dataset.status })
                });
                showToast("Referral status updated.");
                await adminReferralsPage();
            } catch (error) {
                showToast(error.message, "error");
            }
        });
    });

    $$("[data-ref-convert]").forEach(button => {
        button.addEventListener("click", () => openReferralConversion({
            id: button.dataset.refConvert,
            customer: button.dataset.customer,
            email: button.dataset.email,
            phone: button.dataset.phone,
            agent: button.dataset.agent,
            requirement: button.dataset.requirement
        }));
    });
}

async function openReferralConversion(referral) {
    try {
        const developerList = await api(CONFIG.endpoints.developers);

        const wrapper = createModal(`
        <div class="modal-head">
            <div>
                <span class="eyebrow">REFERRAL CONVERSION</span>
                <h2>Convert referral into an order</h2>
                <p class="muted">Create an order using the referral details below.</p>
            </div>
            <button class="secondary" type="button" data-close aria-label="Close">✕</button>
        </div>

        <div class="referral-conversion-summary">
            <div>
                <span class="referral-summary-label">CUSTOMER</span>
                <strong>${escapeHTML(referral.customer || "—")}</strong>
                <small>${escapeHTML(referral.email || referral.phone || "No contact details supplied")}</small>
            </div>
            <div>
                <span class="referral-summary-label">REFERRED BY</span>
                <strong>${escapeHTML(referral.agent || "—")}</strong>
            </div>
            <div class="referral-summary-requirement">
                <span class="referral-summary-label">ORIGINAL REQUIREMENT</span>
                <p>${escapeHTML(referral.requirement || "No requirement recorded.")}</p>
            </div>
        </div>

        <form id="referralConversionForm">
            <div class="form-grid">
                <label class="wide">
                    Project title *
                    <input name="project_title" maxlength="160" required
                        placeholder="e.g. Business website development">
                </label>

                <label class="wide">
                    Project description *
                    <textarea name="description" rows="4" maxlength="5000" required
                        placeholder="Describe the agreed project scope and deliverables..."></textarea>
                </label>

                <label>
                    Order amount *
                    <input name="amount" type="number" min="0" step="0.01" required
                        placeholder="0.00">
                </label>

                <label>
                    Currency *
                    <select name="currency" required>
                        <option value="USD" selected>USD — US Dollar</option>
                        <option value="RWF">RWF — Rwandan Franc</option>
                    </select>
                </label>

                <label>
                    Priority *
                    <select name="priority" required>
                        ${CONFIG.priorities.map(priority => `
                            <option value="${priority}" ${priority === "normal" ? "selected" : ""}>
                                ${formatTitle(priority)}
                            </option>
                        `).join("")}
                    </select>
                </label>

                <label>
                    Assign developer
                    <select name="assigned_to">
                        <option value="">Not assigned yet</option>
                        ${developerList
                            .filter(developer => developer.active)
                            .map(developer => `
                                <option value="${escapeHTML(developer.id)}">
                                    ${escapeHTML(developer.name)}
                                </option>
                            `).join("")}
                    </select>
                </label>
            </div>

            <p class="referral-conversion-note">
                The customer and referring agent will remain linked to this order.
                The agent commission is earned only after the customer fully pays.
            </p>

            <div class="modal-actions">
                <button class="secondary" type="button" data-close>Cancel</button>
                <button class="primary" type="submit">Convert to order</button>
            </div>
        </form>
    `);

    $("#referralConversionForm", wrapper).addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = $("button[type='submit']", form);
        const payload = Object.fromEntries(new FormData(form));
        payload.amount = Number(payload.amount);
        payload.assigned_to = payload.assigned_to
            ? Number(payload.assigned_to)
            : null;

        if (!Number.isFinite(payload.amount) || payload.amount < 0) {
            showToast("Enter a valid non-negative order amount.", "error");
            return;
        }

        setButtonLoading(button, true, "Converting...");
        try {
            const result = await api(
                `${CONFIG.endpoints.adminReferrals}/${referral.id}/convert`,
                {
                    method: "POST",
                    body: JSON.stringify(payload)
                }
            );

            closeModal();
            showToast(`Referral converted to ${result.order_code}.`);
            await adminReferralsPage();
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (button.isConnected) setButtonLoading(button, false);
        }
    });
    } catch (error) {
        showToast(error.message, "error");
    }
}

async function adminCommissionsPage() {
    const rows = await api(CONFIG.endpoints.adminCommissions);
    const tableRows = rows.map(c => `<tr><td class="person-cell"><strong>${escapeHTML(c.agent_name)}</strong><small>${escapeHTML(c.agent_email)}</small></td><td>${escapeHTML(c.customer_name)}</td><td>${escapeHTML(c.order_code)}</td><td>${money(c.amount,c.currency)}</td><td><span class="badge ${escapeHTML(c.status)}">${escapeHTML(formatTitle(c.status))}</span></td><td>${c.status === "earned" ? `<button class="primary" data-pay-commission="${c.id}">Mark paid</button>` : c.paid_at ? formatDate(c.paid_at) : "—"}</td></tr>`);
    $("#content").innerHTML = `<section class="panel"><h2>Agent commissions</h2><p class="muted">A commission is <strong>Earned · awaiting payout</strong> once the customer pays in full. It becomes <strong>Paid</strong> only after an administrator records the payment to the agent.</p>${simpleTable(["Agent","Customer","Order","Commission","Status","Payout"],tableRows,"No commissions have been earned yet.")}</section>`;
    $$("[data-pay-commission]").forEach(button => button.addEventListener("click", () => {
      const row = button.closest("tr");
      const agent = row?.querySelector(".person-cell strong")?.textContent || "this agent";
      const amount = row?.children?.[3]?.textContent?.trim() || "USD $35.00";
      const wrapper = createModal(`
        <div class="modal-head">
          <div><span class="eyebrow">COMMISSION PAYOUT</span><h2>Confirm commission payment</h2></div>
          <button class="secondary" type="button" data-close>✕</button>
        </div>
        <p>You're about to mark <strong>${escapeHTML(amount)}</strong> as paid to <strong>${escapeHTML(agent)}</strong>.</p>
        <p class="muted">Only continue after the payment has actually been sent to the agent. This action records the payout and sends the agent a notification.</p>
        <div class="modal-actions">
          <button class="secondary" type="button" data-close>Cancel</button>
          <button class="primary" type="button" id="confirmCommissionPayment">Confirm payment</button>
        </div>
      `);
      $("#confirmCommissionPayment", wrapper).addEventListener("click", async event => {
        const confirmButton = event.currentTarget;
        setButtonLoading(confirmButton, true, "Recording payment...");
        try {
          await api(`${CONFIG.endpoints.adminCommissions}/${button.dataset.payCommission}/pay`, {method:"POST", body:JSON.stringify({})});
          closeModal();
          showToast("Payment recorded. The agent has been notified.");
          await adminCommissionsPage();
        } catch(error) {
          showToast(error.message, "error");
        } finally {
          if (confirmButton.isConnected) setButtonLoading(confirmButton, false);
        }
      });
    }));
}


/* ============================================================
   25. APPLICATION STARTUP
   ============================================================ */

document.addEventListener("DOMContentLoaded", initialiseApp);

document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        stopDashboardRefresh();
    } else if (
        state.currentUser &&
        ["dashboard", "my-work"].includes(state.activePage)
    ) {
        startDashboardRefresh();
    }
});

window.addEventListener("beforeunload", stopDashboardRefresh);
