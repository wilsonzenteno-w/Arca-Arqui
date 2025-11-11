import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import morgan from "morgan";
import mongoose from "mongoose";

dotenv.config();

const app = express();
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

app.use(
  cors({
    origin: [FRONTEND_URL],
    credentials: true,
  })
);
app.use(express.json());
app.use(morgan("dev"));

/* ============================
 *  Conexión a Mongo
 * ============================ */
const MONGO_URI = (process.env.MONGO_URI || "").trim();
if (!MONGO_URI) {
  console.error("[hr-svc] ❌ Falta MONGO_URI en .env");
  process.exit(1);
}
if (!/^mongodb(\+srv)?:\/\//i.test(MONGO_URI)) {
  console.error("[hr-svc] ❌ MONGO_URI inválido");
  process.exit(1);
}

mongoose.connection.on("connected", () => {
  console.log("[hr-svc] ✅ Mongo conectado:", mongoose.connection.name);
});
mongoose.connection.on("error", (err) => {
  console.error("[hr-svc] ❌ Error de conexión Mongo:", err?.message || err);
});

await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 10_000 } as any);

/* ============================
 *  Modelo (alineado con FE)
 * ============================ */
const employeeSchema = new mongoose.Schema(
  {
    ci:        { type: String },
    email:     { type: String }, // opcional
    firstName: { type: String, required: true },
    lastName:  { type: String, required: true },
    area:      { type: String, required: true },
    position:  { type: String, required: true },
    salary:    { type: Number, required: true },
    status:    { type: String, enum: ["active","terminated"], default: "active" },
    hireDate:  { type: Date, default: () => new Date() },
    terminationDate: { type: Date },
    notes:     { type: String },
    disabled:  { type: Boolean, default: false },
    createdBy: { type: String }, // inyectado por gateway
  },
  { timestamps: true }
);

// Índice único *parcial* sobre email: garantiza unicidad solo cuando email es string
employeeSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } } }
);

const Employee = mongoose.model("Employee", employeeSchema);

// --- Asegurar índices sin usar mongoose.connection.db
async function ensureEmailIndex() {
  try {
    // Intenta sincronizar índices con la definición del schema
    await Employee.syncIndexes();
    console.log("[hr-svc] ✅ Índices sincronizados");
  } catch (e: any) {
    console.warn("[hr-svc] ⚠️ syncIndexes lanzó:", e?.message || e);
    // Si hay conflicto con un índice legado (email_1 sin parcial), lo quitamos y reintetamos
    try {
      await Employee.collection.dropIndex("email_1");
      console.log("[hr-svc] ℹ️ Índice legado 'email_1' eliminado");
      await Employee.syncIndexes();
      console.log("[hr-svc] ✅ Índices re-sincronizados");
    } catch (e2: any) {
      console.warn("[hr-svc] ⚠️ No se pudo ajustar el índice de email:", e2?.message || e2);
    }
  }
}
await ensureEmailIndex();

/* ============================
 *  Salud
 * ============================ */
app.get("/health", (_req, res) => res.json({ ok: true, service: "hr" }));
app.get("/", (_req, res) => res.send("hr-svc up"));

/* ============================
 *  Auth mínima (headers del gateway)
 * ============================ */
function requireAuth(req: any, res: any, next: any) {
  const uid = req.headers["x-user-id"];
  const role = req.headers["x-user-role"];
  if (!uid || !role) return res.status(401).json({ error: "no autorizado" });
  next();
}
function requireAdmin(req: any, res: any, next: any) {
  const role = req.headers["x-user-role"];
  if (role !== "admin") return res.status(403).json({ error: "solo admin" });
  next();
}

// Helpers para exponer con los dos prefijos:
const HR   = (p: string) => "/hr" + p;
const ROOT = (p: string) => p;

/* ============================
 *  Endpoints HR
 * ============================ */

// Count
app.get(HR("/employees/count"), requireAuth, async (_req, res) => {
  const total = await Employee.countDocuments();
  res.json({ total });
});
app.get(ROOT("/employees/count"), requireAuth, async (_req, res) => {
  const total = await Employee.countDocuments();
  res.json({ total });
});

// List
app.get(HR("/employees"), requireAuth, async (_req, res) => {
  const docs = await Employee.find().sort({ createdAt: -1 }).lean();
  res.json(docs);
});
app.get(ROOT("/employees"), requireAuth, async (_req, res) => {
  const docs = await Employee.find().sort({ createdAt: -1 }).lean();
  res.json(docs);
});

// GET by ID (lo usa vac-svc)
app.get(HR("/employees/:id"), requireAuth, async (req, res) => {
  const { id } = req.params;
  const doc = await Employee.findById(id).lean();
  if (!doc) return res.status(404).json({ error: "no encontrado" });
  res.json(doc);
});
app.get(ROOT("/employees/:id"), requireAuth, async (req, res) => {
  const { id } = req.params;
  const doc = await Employee.findById(id).lean();
  if (!doc) return res.status(404).json({ error: "no encontrado" });
  res.json(doc);
});

// Create
app.post(HR("/employees"), requireAuth, requireAdmin, async (req: any, res) => {
  try {
    const { ci, email, firstName, lastName, area, position, salary } = req.body || {};
    if (!firstName || !lastName || !area || !position || typeof salary !== "number") {
      return res.status(400).json({ error: "Requeridos: firstName,lastName,area,position,salary" });
    }
    const createdBy = (req.headers["x-user-id"] as string) || undefined;
    const doc = await Employee.create({
      ci, email, firstName, lastName, area, position, salary,
      status: "active", createdBy,
    });
    res.status(201).json(doc);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo crear empleado", detail: e.message });
  }
});
app.post(ROOT("/employees"), requireAuth, requireAdmin, async (req: any, res) => {
  try {
    const { ci, email, firstName, lastName, area, position, salary } = req.body || {};
    if (!firstName || !lastName || !area || !position || typeof salary !== "number") {
      return res.status(400).json({ error: "Requeridos: firstName,lastName,area,position,salary" });
    }
    const createdBy = (req.headers["x-user-id"] as string) || undefined;
    const doc = await Employee.create({
      ci, email, firstName, lastName, area, position, salary,
      status: "active", createdBy,
    });
    res.status(201).json(doc);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo crear empleado", detail: e.message });
  }
});

// Patch
app.patch(HR("/employees/:id"), requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const doc = await Employee.findByIdAndUpdate(id, req.body || {}, { new: true });
    if (!doc) return res.status(404).json({ error: "no encontrado" });
    res.json(doc);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo modificar", detail: e.message });
  }
});
app.patch(ROOT("/employees/:id"), requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const doc = await Employee.findByIdAndUpdate(id, req.body || {}, { new: true });
    if (!doc) return res.status(404).json({ error: "no encontrado" });
    res.json(doc);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo modificar", detail: e.message });
  }
});

// Terminate
app.post(HR("/employees/:id/terminate"), requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const now = new Date();
    const doc = await Employee.findByIdAndUpdate(
      id,
      { status: "terminated", terminationDate: now },
      { new: true }
    );
    if (!doc) return res.status(404).json({ error: "no encontrado" });
    res.json(doc);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo dar de baja", detail: e.message });
  }
});
app.post(ROOT("/employees/:id/terminate"), requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const now = new Date();
    const doc = await Employee.findByIdAndUpdate(
      id,
      { status: "terminated", terminationDate: now },
      { new: true }
    );
    if (!doc) return res.status(404).json({ error: "no encontrado" });
    res.json(doc);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo dar de baja", detail: e.message });
  }
});

// Delete
app.delete(HR("/employees/:id"), requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const gone = await Employee.findByIdAndDelete(id);
  if (!gone) return res.status(404).json({ error: "no encontrado" });
  res.json({ ok: true });
});
app.delete(ROOT("/employees/:id"), requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const gone = await Employee.findByIdAndDelete(id);
  if (!gone) return res.status(404).json({ error: "no encontrado" });
  res.json({ ok: true });
});

/* ============================
 *  Start
 * ============================ */
const port = Number(process.env.PORT || 4003);
app.listen(port, () => console.log("HR-service on http://localhost:" + port));
