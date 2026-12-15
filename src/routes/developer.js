const router = require("express").Router();
const db = require("../db");
const { logActivity } = require("../utils/audit");
const { notifyAdmins } = require("../utils/notifications");
const allowedStatuses = ["in_progress","review","changes_requested"];

router.get("/orders", (req, res) => {
  res.json(db.prepare(`SELECT id,order_code,customer_name,project_title,description,priority,status,deadline,updated_at
    FROM orders WHERE assigned_to=? AND status!='cancelled' ORDER BY deadline IS NULL, deadline ASC`).all(req.user.id));
});
router.get("/orders/:id", (req, res) => {
  const order = db.prepare(`SELECT id,order_code,customer_name,project_title,description,priority,status,deadline,updated_at
    FROM orders WHERE id=? AND assigned_to=?`).get(Number(req.params.id),req.user.id);
  if (!order) return res.status(404).json({ error: "Project not found or not assigned to your account." });
  const updates = db.prepare("SELECT id,message,progress,created_at FROM updates WHERE order_id=? ORDER BY created_at DESC").all(order.id);
  res.json({ order, updates });
});
router.post("/orders/:id/updates", (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare("SELECT id,status FROM orders WHERE id=? AND assigned_to=?").get(id,req.user.id);
  if (!order) return res.status(404).json({ error: "Project not found or not assigned to your account." });
  const message = String(req.body.message || "").trim();
  const progress = Number(req.body.progress);
  if (!message || !Number.isInteger(progress) || progress < 0 || progress > 100) return res.status(400).json({ error: "A progress note and a whole-number progress value from 0 to 100 are required." });
  db.prepare("INSERT INTO updates (order_id,user_id,message,progress) VALUES (?,?,?,?)").run(id,req.user.id,message,progress);
  db.prepare("UPDATE orders SET updated_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
  logActivity(id,req.user.id,"Developer update",`Progress ${progress}%: ${message}`);
  const orderDetails = db.prepare("SELECT order_code, project_title FROM orders WHERE id = ?").get(id);
  notifyAdmins({ actorId: req.user.id, type: "developer_update", title: "Developer submitted an update", message: `${orderDetails.order_code} — ${orderDetails.project_title}: ${progress}% progress.`, targetPage: "orders", targetId: id });
  res.status(201).json({ message: "Update submitted." });
});
router.patch("/orders/:id/status", (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare("SELECT id,status FROM orders WHERE id=? AND assigned_to=?").get(id,req.user.id);
  if (!order) return res.status(404).json({ error: "Project not found or not assigned to your account." });
  const status = req.body.status;
  if (!allowedStatuses.includes(status)) return res.status(400).json({ error: "Developers may set status to In Progress, Review or Changes Requested only." });
  if (order.status === "completed" || order.status === "cancelled") return res.status(409).json({ error: "This project is closed and cannot be changed." });
  db.prepare("UPDATE orders SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(status,id);
  logActivity(id,req.user.id,"Developer changed status",`${order.status} → ${status}.`);
  const orderDetails = db.prepare("SELECT order_code, project_title FROM orders WHERE id = ?").get(id);
  notifyAdmins({ actorId: req.user.id, type: "developer_status", title: "Developer updated project status", message: `${orderDetails.order_code} — ${orderDetails.project_title} is now ${status.replaceAll("_", " ")}.`, targetPage: "orders", targetId: id });
  res.json({ message: "Project status updated." });
});
module.exports = router;
