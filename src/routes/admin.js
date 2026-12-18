const router = require("express").Router();
const db = require("../db");
const bcrypt = require("bcryptjs");
const { logActivity } = require("../utils/audit");
const { createNotification } = require("../utils/notifications");
const { sendAccountCreatedEmail, sendDeveloperAssignmentEmail } = require("../services/email.service");

router.use("/agents", require("./agent-admin"));

const statuses = [
  "new",
  "assigned",
  "in_progress",
  "review",
  "changes_requested",
  "completed",
  "cancelled"
];

const priorities = ["low", "normal", "high", "urgent"];

const paymentStatuses = [
  "pending",
  "deposit_paid",
  "paid",
  "refunded"
];

const FIXED_COMMISSION = 35;


// ============================================================
// REFERRAL TIMELINE HELPER
// ============================================================

function recordReferralEvent(referralId, eventType, description, actorId) {
  db.prepare(`
    INSERT INTO referral_timeline (
      referral_id,
      event_type,
      description,
      actor_id
    )
    VALUES (?, ?, ?, ?)
  `).run(
    referralId,
    eventType,
    description,
    actorId || null
  );
}


// ============================================================
// DASHBOARD
// ============================================================

router.get("/dashboard", (req, res) => {
  const counts = db.prepare(`
    SELECT
      COUNT(*) total,
      SUM(status='new') new_count,
      SUM(status='assigned') assigned_count,
      SUM(status='in_progress') in_progress_count,
      SUM(status='review') review_count,
      SUM(status='completed') completed_count
    FROM orders
    WHERE archived_at IS NULL
  `).get();

  const developers = db.prepare(`
    SELECT
      u.id,
      u.name,
      u.email,
      u.active,
      COUNT(o.id) assigned_count,
      SUM(
        CASE
          WHEN o.status IN (
            'assigned',
            'in_progress',
            'changes_requested'
          )
          THEN 1 ELSE 0
        END
      ) active_count
    FROM users u
    LEFT JOIN orders o
      ON o.assigned_to = u.id
      AND o.archived_at IS NULL
    WHERE u.role = 'developer'
    GROUP BY u.id
    ORDER BY u.name
  `).all();

  const recent = db.prepare(`
    SELECT
      o.*,
      u.name developer_name
    FROM orders o
    LEFT JOIN users u ON u.id = o.assigned_to
    WHERE o.archived_at IS NULL
    ORDER BY o.created_at DESC
    LIMIT 8
  `).all();

  res.json({ counts, developers, recent });
});


// ============================================================
// ORDERS
// ============================================================

router.get("/orders", (req, res) => {
  const { status, q } = req.query;

  let sql = `
    SELECT o.*, u.name developer_name
    FROM orders o
    LEFT JOIN users u ON u.id = o.assigned_to
    WHERE o.archived_at IS NULL
  `;

  const args = [];

  if (status && statuses.includes(status)) {
    sql += " AND o.status = ?";
    args.push(status);
  }

  if (q) {
    sql += `
      AND (
        o.order_code LIKE ?
        OR o.customer_name LIKE ?
        OR o.project_title LIKE ?
      )
    `;

    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  sql += " ORDER BY o.created_at DESC";

  res.json(db.prepare(sql).all(...args));
});


router.post("/orders", (req, res) => {
  const b = req.body || {};

  const required = [
    "customer_name",
    "project_title",
    "description"
  ];

  if (required.some(k => !String(b[k] || "").trim())) {
    return res.status(400).json({
      error: "Customer name, project title and description are required."
    });
  }

  if (b.priority && !priorities.includes(b.priority)) {
    return res.status(400).json({
      error: "Invalid priority."
    });
  }

  if (
    b.assigned_to &&
    (
      !Number.isSafeInteger(Number(b.assigned_to)) ||
      !db.prepare(`
        SELECT id
        FROM users
        WHERE id = ?
          AND role = 'developer'
          AND active = 1
      `).get(Number(b.assigned_to))
    )
  ) {
    return res.status(400).json({
      error: "Select an active developer."
    });
  }

  if (
    b.amount !== "" &&
    b.amount != null &&
    (
      !Number.isFinite(Number(b.amount)) ||
      Number(b.amount) < 0
    )
  ) {
    return res.status(400).json({
      error: "Amount must be a valid non-negative number."
    });
  }

  const code = `ZF-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;

  const assigned = b.assigned_to
    ? Number(b.assigned_to)
    : null;

  const result = db.prepare(`
    INSERT INTO orders (
      order_code,
      customer_name,
      customer_email,
      customer_phone,
      project_title,
      description,
      package_name,
      amount,
      currency,
      priority,
      status,
      deadline,
      assigned_to,
      created_by
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    code,
    String(b.customer_name).trim(),
    b.customer_email || null,
    b.customer_phone || null,
    String(b.project_title).trim(),
    String(b.description).trim(),
    b.package_name || null,
    b.amount === "" || b.amount == null
      ? null
      : Number(b.amount),
    b.currency || "USD",
    b.priority || "normal",
    assigned ? "assigned" : "new",
    b.deadline || null,
    assigned,
    req.user.id
  );

  const id = Number(result.lastInsertRowid);

  logActivity(
    id,
    req.user.id,
    "Order created",
    `Order ${code} created${assigned ? ` and assigned to developer #${assigned}` : ""}.`
  );
  if (assigned) {
    createNotification({
      userId: assigned, actorId: req.user.id, type: "order_assigned",
      title: "New project assigned", message: `${code} — ${String(b.project_title).trim()} has been assigned to you.`,
      targetPage: "my-work", targetId: id
    });
    const developer = db.prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'developer'").get(assigned);
    const assignedOrder = db.prepare("SELECT id, order_code, project_title, description, priority, deadline FROM orders WHERE id = ?").get(id);
    void sendDeveloperAssignmentEmail(developer, assignedOrder).catch(error => {
      console.error('[email:developer_assignment] Unexpected delivery error:', error.message);
    });
  }

  res.status(201).json(
    db.prepare("SELECT * FROM orders WHERE id = ?").get(id)
  );
});


router.get("/orders/:id", (req, res) => {
  const order = db.prepare(`
    SELECT
      o.*,
      u.name developer_name,
      c.name creator_name
    FROM orders o
    LEFT JOIN users u ON u.id = o.assigned_to
    JOIN users c ON c.id = o.created_by
    WHERE o.id = ?
  `).get(Number(req.params.id));

  if (!order) {
    return res.status(404).json({
      error: "Order not found."
    });
  }

  const updates = db.prepare(`
    SELECT
      p.*,
      u.name user_name,
      u.role
    FROM updates p
    JOIN users u ON u.id = p.user_id
    WHERE p.order_id = ?
    ORDER BY p.created_at DESC
  `).all(order.id);

  const activity = db.prepare(`
    SELECT
      a.*,
      u.name actor_name
    FROM activity_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.order_id = ?
    ORDER BY a.created_at DESC
  `).all(order.id);

  res.json({ order, updates, activity });
});


// ============================================================
// UPDATE ORDER AND COMMISSION
// ============================================================

router.patch("/orders/:id", (req, res) => {
  const id = Number(req.params.id);

  const old = db.prepare(`
    SELECT *
    FROM orders
    WHERE id = ?
      AND archived_at IS NULL
  `).get(id);

  if (!old) {
    return res.status(404).json({
      error: "Order not found."
    });
  }

  const b = req.body || {};

  const nextStatus = b.status ?? old.status;
  const nextPriority = b.priority ?? old.priority;
  const nextPayment = b.payment_status ?? old.payment_status;

  if (
    !statuses.includes(nextStatus) ||
    !priorities.includes(nextPriority) ||
    !paymentStatuses.includes(nextPayment)
  ) {
    return res.status(400).json({
      error: "Invalid status, priority or payment status."
    });
  }

  let assigned = old.assigned_to;

  if (Object.prototype.hasOwnProperty.call(b, "assigned_to")) {
    assigned =
      b.assigned_to === null || b.assigned_to === ""
        ? null
        : Number(b.assigned_to);

    if (
      assigned !== null &&
      (
        !Number.isSafeInteger(assigned) ||
        !db.prepare(`
          SELECT id
          FROM users
          WHERE id = ?
            AND role = 'developer'
            AND active = 1
        `).get(assigned)
      )
    ) {
      return res.status(400).json({
        error: "Select an active developer."
      });
    }
  }

  const accepted = Object.prototype.hasOwnProperty.call(
    b,
    "customer_accepted"
  )
    ? (b.customer_accepted ? 1 : 0)
    : old.customer_accepted;

  const updateOrderAndCommission = db.transaction(() => {

    db.prepare(`
      UPDATE orders
      SET
        status = ?,
        priority = ?,
        deadline = ?,
        assigned_to = ?,
        payment_status = ?,
        customer_accepted = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      nextStatus,
      nextPriority,
      b.deadline ?? old.deadline,
      assigned,
      nextPayment,
      accepted,
      id
    );

    if (assigned !== old.assigned_to) {
      const previous = old.assigned_to
        ? db.prepare(
            "SELECT name FROM users WHERE id = ?"
          ).get(old.assigned_to)?.name
        : "Unassigned";

      const current = assigned
        ? db.prepare(
            "SELECT name FROM users WHERE id = ?"
          ).get(assigned)?.name
        : "Unassigned";

      logActivity(
        id,
        req.user.id,
        "Developer reassigned",
        `${previous} → ${current}.`
      );
      if (assigned) createNotification({
        userId: assigned, actorId: req.user.id, type: "order_assigned",
        title: "Project assigned to you", message: `${old.order_code} — ${old.project_title} has been assigned to you.`,
        targetPage: "my-work", targetId: id
      });
    }

    if (nextStatus !== old.status) {
      logActivity(
        id,
        req.user.id,
        "Status changed",
        `${old.status} → ${nextStatus}.`
      );
      if (assigned) createNotification({
        userId: assigned, actorId: req.user.id, type: "order_status",
        title: "Project status updated", message: `${old.order_code} is now ${nextStatus.replaceAll("_", " ")}.`,
        targetPage: "my-work", targetId: id
      });
    }

    // --------------------------------------------------------
    // PAYMENT AND REFERRAL COMMISSION
    // --------------------------------------------------------

    if (nextPayment !== old.payment_status) {
      logActivity(
        id,
        req.user.id,
        "Payment updated",
        `${old.payment_status} → ${nextPayment}.`
      );

      const referral = db.prepare(`
        SELECT id, agent_id
        FROM referrals
        WHERE order_id = ?
      `).get(id);

      if (referral) {
        const existing = db.prepare(`
          SELECT id, status
          FROM commissions
          WHERE referral_id = ?
        `).get(referral.id);

        if (nextPayment === "paid") {

          if (existing) {
            if (existing.status === "reversed") {
              db.prepare(`
                UPDATE commissions
                SET
                  amount = ?,
                  currency = 'USD',
                  status = 'earned',
                  earned_at = CURRENT_TIMESTAMP,
                  paid_at = NULL,
                  paid_by = NULL
                WHERE id = ?
              `).run(FIXED_COMMISSION, existing.id);

              recordReferralEvent(
                referral.id,
                "commission_earned",
                "A fixed USD $35 commission was re-earned after the order was fully paid.",
                req.user.id
              );
              createNotification({ userId: referral.agent_id, actorId: req.user.id, type: "commission_earned", title: "🎉 Your commission is back!", message: `Great news! Your USD $35.00 commission for ${old.order_code} has been re-earned after the customer completed full payment. Well done!`, targetPage: "agent-commissions", targetId: referral.id });

            } else if (existing.status === "earned") {
              // Already earned. Do not create a duplicate event.
            }

            // A commission already paid is not recreated.
          } else {
            db.prepare(`
              INSERT INTO commissions (
                referral_id,
                order_id,
                agent_id,
                amount,
                currency,
                status
              )
              VALUES (?, ?, ?, ?, 'USD', 'earned')
            `).run(
              referral.id,
              id,
              referral.agent_id,
              FIXED_COMMISSION
            );

            recordReferralEvent(
              referral.id,
              "commission_earned",
              "A fixed USD $35 commission was earned after the customer fully paid the order.",
              req.user.id
            );
            createNotification({ userId: referral.agent_id, actorId: req.user.id, type: "commission_earned", title: "🎉 Congratulations! Commission earned", message: `Well done! You have earned USD $35.00 for your successful referral linked to order ${old.order_code}. The customer has paid in full. Your commission is now awaiting payout.`, targetPage: "agent-commissions", targetId: referral.id });
          }

          logActivity(
            id,
            req.user.id,
            "Agent commission earned",
            `A fixed USD $35 commission was earned for referral #${referral.id} after full payment.`
          );

        } else if (existing && existing.status === "earned") {

          db.prepare(`
            UPDATE commissions
            SET status = 'reversed'
            WHERE id = ?
          `).run(existing.id);

          recordReferralEvent(
            referral.id,
            "commission_reversed",
            "The commission was reversed because the order is no longer fully paid.",
            req.user.id
          );
          createNotification({ userId: referral.agent_id, actorId: req.user.id, type: "commission_reversed", title: "Commission reversed", message: `Your commission for ${old.order_code} was reversed because the order is no longer fully paid.`, targetPage: "agent-commissions", targetId: referral.id });

          logActivity(
            id,
            req.user.id,
            "Agent commission reversed",
            `Referral #${referral.id} is no longer fully paid.`
          );
        }
      }
    }

    if (accepted !== old.customer_accepted) {
      logActivity(
        id,
        req.user.id,
        "Customer acceptance updated",
        accepted
          ? "Customer accepted the delivery."
          : "Customer acceptance withdrawn."
      );
    }
  });

  updateOrderAndCommission();

  // Notify only the developer who is newly assigned; never notify the previous developer.
  if (assigned && assigned !== old.assigned_to) {
    const developer = db.prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'developer'").get(assigned);
    const assignedOrder = db.prepare("SELECT id, order_code, project_title, description, priority, deadline FROM orders WHERE id = ?").get(id);
    void sendDeveloperAssignmentEmail(developer, assignedOrder).catch(error => {
      console.error('[email:developer_assignment] Unexpected delivery error:', error.message);
    });
  }

  res.json(
    db.prepare("SELECT * FROM orders WHERE id = ?").get(id)
  );
});


// ============================================================
// ARCHIVE AND RESTORE ORDERS
// ============================================================

router.post("/orders/:id/archive", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid order ID."
    });
  }

  const order = db.prepare(`
    SELECT id, order_code, archived_at
    FROM orders
    WHERE id = ?
  `).get(id);

  if (!order) {
    return res.status(404).json({
      error: "Order not found."
    });
  }

  if (order.archived_at) {
    return res.status(409).json({
      error: "This order is already archived."
    });
  }

  db.prepare(`
    UPDATE orders
    SET
      archived_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(id);

  logActivity(
    id,
    req.user.id,
    "Order archived",
    `${order.order_code} archived.`
  );

  res.json({ message: "Order archived." });
});


router.post("/orders/:id/restore", (req, res) => {
  const id = Number(req.params.id);

  const order = db.prepare(`
    SELECT id, order_code, archived_at
    FROM orders
    WHERE id = ?
  `).get(id);

  if (!order) {
    return res.status(404).json({
      error: "Order not found."
    });
  }

  if (!order.archived_at) {
    return res.status(409).json({
      error: "This order is not archived."
    });
  }

  db.prepare(`
    UPDATE orders
    SET
      archived_at = NULL,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(id);

  logActivity(
    id,
    req.user.id,
    "Order restored",
    `${order.order_code} restored.`
  );

  res.json({ message: "Order restored." });
});


router.get("/archived-orders", (req, res) => {
  res.json(db.prepare(`
    SELECT
      o.*,
      u.name developer_name
    FROM orders o
    LEFT JOIN users u ON u.id = o.assigned_to
    WHERE o.archived_at IS NOT NULL
    ORDER BY o.archived_at DESC
  `).all());
});


// ============================================================
// DEVELOPERS
// ============================================================

router.get("/developers", (req, res) => {
  res.json(db.prepare(`
    SELECT id, name, email, active, created_at
    FROM users
    WHERE role = 'developer'
    ORDER BY name
  `).all());
});


router.post("/developers", (req, res) => {
  const { name, email, password } = req.body || {};

  if (
    !name ||
    !email ||
    !password ||
    String(password).length < 10
  ) {
    return res.status(400).json({
      error: "Name, email and a password of at least 10 characters are required."
    });
  }

  try {
    const result = db.prepare(`
      INSERT INTO users (
        name,
        email,
        password_hash,
        role
      )
      VALUES (?, ?, ?, 'developer')
    `).run(
      String(name).trim(),
      String(email).trim(),
      bcrypt.hashSync(String(password), 12)
    );

    logActivity(
      null,
      req.user.id,
      "Developer account created",
      `Developer #${result.lastInsertRowid} (${email}) created.`
    );

    const createdUser = { id: Number(result.lastInsertRowid), name: String(name).trim(), email: String(email).trim() };
    res.status(201).json(createdUser);
    void sendAccountCreatedEmail(createdUser);

  } catch (e) {
    if (String(e.message).includes("UNIQUE")) {
      return res.status(409).json({
        error: "An account with that email already exists."
      });
    }

    throw e;
  }
});


router.patch("/developers/:id", (req, res) => {
  const id = Number(req.params.id);

  const user = db.prepare(`
    SELECT id, name, active
    FROM users
    WHERE id = ?
      AND role = 'developer'
  `).get(id);

  if (!user) {
    return res.status(404).json({
      error: "Developer not found."
    });
  }

  const active = req.body.active ? 1 : 0;

  db.prepare(`
    UPDATE users
    SET active = ?
    WHERE id = ?
  `).run(active, id);

  logActivity(
    null,
    req.user.id,
    "Developer account updated",
    `${user.name} ${active ? "activated" : "deactivated"}.`
  );

  res.json({
    id,
    active: Boolean(active)
  });
});


// ============================================================
// REFERRALS
// ============================================================

// Get all referrals for the admin dashboard.
router.get("/referrals", (req, res) => {
  try {
    const referrals = db.prepare(`
      SELECT
        r.*,
        u.name AS agent_name,
        u.email AS agent_email,
        o.order_code,
        o.project_title,
        o.payment_status
      FROM referrals r
      JOIN users u ON u.id = r.agent_id
      LEFT JOIN orders o ON o.id = r.order_id
      ORDER BY r.created_at DESC
    `).all();

    res.json(referrals);

  } catch (error) {
    console.error("Failed to load referrals:", error);

    res.status(500).json({
      error: "Unable to load referrals."
    });
  }
});


// Get the complete timeline for a referral.
router.get("/referrals/:id/timeline", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid referral ID."
    });
  }

  const referral = db.prepare(`
    SELECT id
    FROM referrals
    WHERE id = ?
  `).get(id);

  if (!referral) {
    return res.status(404).json({
      error: "Referral not found."
    });
  }

  const timeline = db.prepare(`
    SELECT
      t.id,
      t.event_type,
      t.description,
      t.created_at,
      t.actor_id,
      u.name AS actor_name,
      u.role AS actor_role
    FROM referral_timeline t
    LEFT JOIN users u ON u.id = t.actor_id
    WHERE t.referral_id = ?
    ORDER BY t.created_at ASC, t.id ASC
  `).all(id);

  res.json(timeline);
});


// Active agents available for admin referral assignment.
router.get("/referrals/agents", (req, res) => {
  const agents = db.prepare(`
    SELECT
      u.id,
      u.name,
      u.email,
      p.referral_code
    FROM users u
    JOIN agent_profiles p ON p.user_id = u.id
    WHERE u.role = 'agent'
      AND u.active = 1
    ORDER BY u.name
  `).all();

  res.json(agents);
});


// Admin creates a referral on behalf of an agent.
router.post("/referrals", (req, res) => {
  const b = req.body || {};

  const customerName = String(b.customer_name || "").trim();
  const customerEmail = String(b.customer_email || "").trim().toLowerCase();
  const customerPhone = String(b.customer_phone || "").trim();
  const businessNeed = String(b.business_need || "").trim();
  const agentId = Number(b.agent_id);

  if (
    !customerName ||
    customerName.length > 120 ||
    !businessNeed ||
    businessNeed.length > 2000 ||
    !Number.isSafeInteger(agentId) ||
    agentId <= 0
  ) {
    return res.status(400).json({
      error: "Enter the customer name, requirement and a valid agent."
    });
  }

  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    return res.status(400).json({
      error: "Enter a valid customer email."
    });
  }

  const agent = db.prepare(`
    SELECT u.id, u.name
    FROM users u
    JOIN agent_profiles p ON p.user_id = u.id
    WHERE u.id = ?
      AND u.role = 'agent'
      AND u.active = 1
  `).get(agentId);

  if (!agent) {
    return res.status(400).json({
      error: "Select an active agent."
    });
  }

  const createReferral = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO referrals (
        agent_id,
        customer_name,
        customer_email,
        customer_phone,
        business_need,
        commission_rate,
        referral_code
      )
      VALUES (?, ?, ?, ?, ?, ?, (SELECT referral_code FROM agent_profiles WHERE user_id=?))
    `).run(
      agentId,
      customerName,
      customerEmail || null,
      customerPhone || null,
      businessNeed,
      FIXED_COMMISSION,
      agentId
    );

    const id = Number(result.lastInsertRowid);

    recordReferralEvent(
      id,
      "submitted",
      "Referral registered by administrator and assigned to " + agent.name + ".",
      req.user.id
    );

    logActivity(
      null,
      req.user.id,
      "Referral added by administrator",
      `Referral #${id} for ${customerName} assigned to agent ${agent.name}.`
    );
    createNotification({
      userId: agentId, actorId: req.user.id, type: "referral_submitted",
      title: "A referral was added to your account", message: `${customerName}'s referral has been assigned to you.`,
      targetPage: "agent-referrals", targetId: id
    });

    return id;
  });

  const id = createReferral();

  res.status(201).json({
    id,
    agent_id: agentId,
    customer_name: customerName,
    status: "submitted"
  });
});


// Update referral status.
router.patch("/referrals/:id/status", (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status || "");

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid referral ID."
    });
  }

  if (!["submitted", "qualified", "rejected"].includes(status)) {
    return res.status(400).json({
      error: "Choose submitted, qualified or rejected. Converted referrals are created through the conversion action."
    });
  }

  const referral = db.prepare(`
    SELECT id, status, agent_id, customer_name
    FROM referrals
    WHERE id = ?
  `).get(id);

  if (!referral) {
    return res.status(404).json({
      error: "Referral not found."
    });
  }

  if (referral.status === "converted") {
    return res.status(409).json({
      error: "A converted referral cannot be changed."
    });
  }

  if (referral.status === status) {
    return res.json({
      id,
      status,
      message: "Referral already has this status."
    });
  }

  const updateReferral = db.transaction(() => {
    db.prepare(`
      UPDATE referrals
      SET
        status = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(status, id);

    const description =
      status === "qualified"
        ? "Referral qualified by administrator."
        : status === "rejected"
          ? "Referral rejected by administrator."
          : "Referral returned to submitted status.";

    recordReferralEvent(
      id,
      status,
      description,
      req.user.id
    );

    logActivity(
      null,
      req.user.id,
      "Referral status updated",
      `Referral #${id}: ${referral.status} → ${status}.`
    );
    createNotification({
      userId: referral.agent_id, actorId: req.user.id, type: "referral_status",
      title: status === "qualified" ? "🎉 Great news! Your referral is qualified" : "Referral status update", message: status === "qualified" ? `Well done! ${referral.customer_name}'s referral has been qualified. Our team will take it forward and keep you updated.` : `${referral.customer_name}'s referral is now ${status}.`,
      targetPage: "agent-referrals", targetId: id
    });
  });

  updateReferral();

  res.json({ id, status });
});


// Convert referral into an order.
router.post("/referrals/:id/convert", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid referral ID."
    });
  }

  const referral = db.prepare(`
    SELECT *
    FROM referrals
    WHERE id = ?
  `).get(id);

  if (!referral) {
    return res.status(404).json({
      error: "Referral not found."
    });
  }

  if (referral.status === "converted" || referral.order_id) {
    return res.status(409).json({
      error: "This referral has already been converted."
    });
  }

  if (referral.status === "rejected") {
    return res.status(409).json({
      error: "Rejected referrals cannot be converted."
    });
  }

  const b = req.body || {};

  const projectTitle = String(b.project_title || "").trim();
  const description = String(
    b.description || referral.business_need || ""
  ).trim();

  const amount = Number(b.amount);

  if (
    !projectTitle ||
    !description ||
    !Number.isFinite(amount) ||
    amount < 0
  ) {
    return res.status(400).json({
      error: "Project title, description and a valid non-negative amount are required."
    });
  }

  const assigned = b.assigned_to
    ? Number(b.assigned_to)
    : null;

  if (
    assigned !== null &&
    (
      !Number.isSafeInteger(assigned) ||
      !db.prepare(`
        SELECT id
        FROM users
        WHERE id = ?
          AND role = 'developer'
          AND active = 1
      `).get(assigned)
    )
  ) {
    return res.status(400).json({
      error: "Select an active developer."
    });
  }

  const code = `ZF-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;

  const convert = db.transaction(() => {
    const orderResult = db.prepare(`
      INSERT INTO orders (
        order_code,
        customer_name,
        customer_email,
        customer_phone,
        project_title,
        description,
        amount,
        currency,
        priority,
        status,
        assigned_to,
        created_by
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      code,
      referral.customer_name,
      referral.customer_email,
      referral.customer_phone,
      projectTitle,
      description,
      amount,
      String(b.currency || "USD").slice(0, 8),
      priorities.includes(b.priority) ? b.priority : "normal",
      assigned ? "assigned" : "new",
      assigned,
      req.user.id
    );

    const orderId = Number(orderResult.lastInsertRowid);

    db.prepare(`
      UPDATE referrals
      SET
        status = 'converted',
        order_id = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(orderId, id);

    recordReferralEvent(
      id,
      "converted",
      `Referral converted into order ${code}.`,
      req.user.id
    );

    logActivity(
      orderId,
      req.user.id,
      "Referral converted",
      `Referral #${id} converted to order ${code}.`
    );
    createNotification({ userId: referral.agent_id, actorId: req.user.id, type: "referral_converted", title: "🚀 Well done! Your referral became an order", message: `Your referral for ${referral.customer_name} has been successfully converted into order ${code}. Thank you for helping ZafariTech grow!`, targetPage: "agent-referrals", targetId: id });
    if (assigned) createNotification({ userId: assigned, actorId: req.user.id, type: "order_assigned", title: "New project assigned", message: `${code} — ${projectTitle} has been assigned to you.`, targetPage: "my-work", targetId: orderId });

    return db.prepare(`
      SELECT *
      FROM orders
      WHERE id = ?
    `).get(orderId);
  });

  res.status(201).json(convert());
});


// ============================================================
// COMMISSIONS
// ============================================================

router.get("/commissions", (req, res) => {
  res.json(db.prepare(`
    SELECT
      c.*,
      u.name agent_name,
      u.email agent_email,
      r.customer_name,
      o.order_code,
      o.project_title
    FROM commissions c
    JOIN users u ON u.id = c.agent_id
    JOIN referrals r ON r.id = c.referral_id
    JOIN orders o ON o.id = c.order_id
    ORDER BY c.earned_at DESC
  `).all());
});


// Mark commission as paid.
router.post("/commissions/:id/pay", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid commission ID."
    });
  }

  const commission = db.prepare(`
    SELECT *
    FROM commissions
    WHERE id = ?
  `).get(id);

  if (!commission) {
    return res.status(404).json({
      error: "Commission not found."
    });
  }

  if (commission.status !== "earned") {
    return res.status(409).json({
      error: "Only earned, unpaid commissions can be marked as paid."
    });
  }

  const payCommission = db.transaction(() => {
    db.prepare(`
      UPDATE commissions
      SET
        status = 'paid',
        paid_at = CURRENT_TIMESTAMP,
        paid_by = ?
      WHERE id = ?
    `).run(req.user.id, id);

    recordReferralEvent(
      commission.referral_id,
      "commission_paid",
      "Fixed USD $35 commission paid to the agent.",
      req.user.id
    );
    createNotification({ userId: commission.agent_id, actorId: req.user.id, type: "commission_paid", title: "💰 Your commission has been paid!", message: `Congratulations! Your USD $${Number(commission.amount).toFixed(2)} commission has been paid. Thank you for bringing business to ZafariTech — keep up the great work!`, targetPage: "agent-commissions", targetId: commission.referral_id });

    logActivity(
      commission.order_id,
      req.user.id,
      "Agent commission paid",
      `Commission #${id} paid to agent #${commission.agent_id}.`
    );
  });

  payCommission();

  res.json({
    id,
    status: "paid"
  });
});


// ============================================================
// ACTIVITY LOG
// ============================================================

router.get("/activity", (req, res) => {
  res.json(db.prepare(`
    SELECT
      a.*,
      u.name actor_name,
      o.order_code
    FROM activity_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    LEFT JOIN orders o ON o.id = a.order_id
    ORDER BY a.created_at DESC
    LIMIT 100
  `).all());
});


module.exports = router;