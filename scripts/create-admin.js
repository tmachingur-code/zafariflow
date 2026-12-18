require("dotenv").config();
const readline = require("readline");
const bcrypt = require("bcryptjs");
const db = require("../src/db");
const { sendAccountCreatedEmail } = require("../src/services/email.service");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = q => new Promise(resolve => rl.question(q, resolve));
(async () => {
  try {
    const name = (await ask("Admin name: ")).trim();
    const email = (await ask("Admin email: ")).trim();
    const password = await ask("Password (minimum 12 characters): ");
    if (!name || !email || password.length < 12) throw new Error("Name/email are required and password must be at least 12 characters.");
    const result = db.prepare("INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,'admin')")
      .run(name,email,bcrypt.hashSync(password,12));
    console.log("Administrator account created.");
    await sendAccountCreatedEmail({ id: Number(result.lastInsertRowid), name, email });
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  finally { rl.close(); db.close(); }
})();
