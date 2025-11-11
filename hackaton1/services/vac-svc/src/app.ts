import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import morgan from "morgan";
import mongoose from "mongoose";
import axios from "axios";

dotenv.config();

const app = express();

const FRONTEND_URL = (process.env.FRONTEND_URL || "http://localhost:5173").trim();
const MONGO_URI    = (process.env.MONGO_URI    || "").trim();
const HR_URL       = (process.env.HR_URL       || "http://localhost:4003").replace(/\/+$/,"");

if (!/^mongodb(\+srv)?:\/\//i.test(MONGO_URI)) {
  console.error("[vac-svc] ❌ Falta o es inválido MONGO_URI");
  process.exit(1);
}

app.use(cors({ origin: [FRONTEND_URL], credentials: true }));
app.use(express.json());
app.use(morgan("dev"));

mongoose.connection.on("connected", () => {
  console.log("[vac-svc] ✅ Mongo conectado:", mongoose.connection.name);
});
mongoose.connection.on("error", (e) => {
  console.error("[vac-svc] ❌ Mongo error:", e?.message || e);
});
await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 10_000 } as any);

/* ============== Modelo ============== */
const vacationSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    startDate:  { type: Date,   required: true },
    endDate:    { type: Date,   required: true },
    days:       { type: Number, required: true },
    status:     { type: String, enum: ["pending","approved","denied"], default: "pending" },
    notes:      { type: String },
    createdBy:  { type: String },
    decidedBy:  { type: String },
  },
  { timestamps: true }
);
const Vacation = mongoose.model("Vacation", vacationSchema);

/* ============== Salud directa (sin router) ============== */
app.get("/health", (_req, res) => res.json({ ok: true, service: "vac" }));

/* ============== Auth mínima (headers del gateway) ============== */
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

/* ============== Helpers ============== */
function diffYearsCompleted(from: Date, to: Date) {
  let years = to.getFullYear() - from.getFullYear();
  const anniv = new Date(to.getFullYear(), from.getMonth(), from.getDate());
  if (to < anniv) years -= 1;
  return Math.max(0, years);
}
function daysInclusive(start: Date, end: Date) {
  return Math.floor((end.getTime() - start.getTime()) / (24*60*60*1000)) + 1;
}

async function fetchEmployee(empId: string, authHeader: string) {
  // Requiere que hr-svc tenga GET /hr/employees/:id
  const r = await axios.get(`${HR_URL}/hr/employees/${empId}`, {
    headers: { Authorization: authHeader },
    timeout: 4000,
  });
  return r.data;
}

async function getTakenDaysForYear(employeeId: string, year: number) {
  const start = new Date(year, 0, 1);
  const end   = new Date(year, 11, 31, 23, 59, 59, 999);
  const approved = await Vacation.find({
    employeeId,
    status: "approved",
    startDate: { $lte: end },
    endDate:   { $gte: start },
  }).lean();

  let total = 0;
  for (const v of approved) {
    const s = new Date(Math.max(start.getTime(), new Date(v.startDate).getTime()));
    const e = new Date(Math.min(end.getTime(),   new Date(v.endDate).getTime()));
    if (e >= s) total += daysInclusive(s, e);
  }
  return total;
}

async function calcEntitlement(emp: any, refDate: Date) {
  const startRef = new Date(emp.hireDate || emp.createdAt);
  const years = diffYearsCompleted(startRef, refDate);
  const entitled = years * 15;           // 15 días por año completo
  const year = refDate.getFullYear();
  const taken = await getTakenDaysForYear(String(emp._id), year);
  const available = Math.max(0, entitled - taken);
  return { year, years, entitled, taken, available };
}

/* ============== Controladores reutilizables ============== */
// GET listado
const listRequests = async (req: any, res: any) => {
  const q: any = {};
  if (req.query.employee) q.employeeId = req.query.employee;
  const docs = await Vacation.find(q).sort({ createdAt: -1 }).lean();
  res.json(docs);
};
// GET count
const countRequests = async (_req: any, res: any) => {
  const total = await Vacation.countDocuments();
  res.json({ total });
};
// POST crear
const createRequest = async (req: any, res: any) => {
  try {
    const { employeeId, startDate, endDate, notes } = req.body || {};
    if (!employeeId || !startDate || !endDate) {
      return res.status(400).json({ error: "employeeId, startDate, endDate son requeridos" });
    }
    const authHeader = req.headers.authorization || "";
    const emp = await fetchEmployee(employeeId, authHeader);
    if (!emp) return res.status(404).json({ error: "empleado no encontrado" });
    if (emp.status !== "active") return res.status(400).json({ error: "empleado no activo" });

    const s = new Date(startDate);
    const e = new Date(endDate);
    if (e < s) return res.status(400).json({ error: "rango de fechas inválido" });

    const yearsAtStart = diffYearsCompleted(new Date(emp.hireDate || emp.createdAt), s);
    if (yearsAtStart < 1) {
      return res.status(400).json({ error: "requiere ≥ 1 año de antigüedad a la fecha de inicio" });
    }

    const year = s.getFullYear();
    const ent = await calcEntitlement(emp, new Date(year, 11, 31));
    const reqDays = daysInclusive(s, e);
    if (reqDays > ent.available) {
      return res.status(400).json({ error: `saldo insuficiente: disponible ${ent.available} día(s) en ${year}` });
    }

    const createdBy = (req.headers["x-user-id"] as string) || undefined;
    const doc = await Vacation.create({
      employeeId, startDate: s, endDate: e, days: reqDays, status: "pending", notes, createdBy,
    });
    res.status(201).json(doc);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo crear solicitud", detail: e.message });
  }
};
// PATCH decidir
const decideRequest = async (req: any, res: any) => {
  try {
    const { id } = req.params;
    const { approve, notes } = req.body as { approve: boolean; notes?: string };

    const v = await Vacation.findById(id);
    if (!v) return res.status(404).json({ error: "no encontrado" });
    if (v.status !== "pending") return res.status(400).json({ error: "ya decidido" });

    const authHeader = req.headers.authorization || "";
    const emp = await fetchEmployee(v.employeeId, authHeader);
    if (!emp || emp.status !== "active") return res.status(400).json({ error: "empleado no activo" });

    if (approve) {
      const year = new Date(v.startDate).getFullYear();
      const ent = await calcEntitlement(emp, new Date(year, 11, 31));
      const taken = await getTakenDaysForYear(String(emp._id), year);
      const available = Math.max(0, ent.entitled - taken);
      if (v.days > available) {
        return res.status(400).json({ error: `saldo insuficiente: disponible ${available} día(s) en ${year}` });
      }
      v.status = "approved";
    } else {
      v.status = "denied";
    }
    v.notes = notes ?? v.notes;
    v.decidedBy = (req.headers["x-user-id"] as string) || undefined;

    await v.save();
    res.json(v);
  } catch (e: any) {
    res.status(400).json({ error: "No se pudo decidir", detail: e?.message });
  }
};

/* ============== Router de Vacaciones (montado en /vac y en /) ============== */
const vac = express.Router();

// health del router (útil si el gateway reescribe a /vac/healthz)
vac.get("/healthz", (_req, res) => res.json({ ok: true, service: "vac" }));

// Saldo por año (GET /vac/entitlement/:empId)
vac.get("/entitlement/:empId", requireAuth, async (req, res) => {
  try {
    const { empId } = req.params;
    const year = Number(req.query.year) || new Date().getFullYear();
    const authHeader = req.headers.authorization || "";

    const emp = await fetchEmployee(empId, authHeader);
    if (!emp) return res.status(404).json({ error: "empleado no encontrado" });
    if (emp.status !== "active") return res.status(400).json({ error: "empleado no activo" });

    const ent = await calcEntitlement(emp, new Date(year, 11, 31));
    res.json(ent);
  } catch (e: any) {
    res.status(400).json({ error: "no se pudo calcular saldo", detail: e?.message });
  }
});

/* ===== Oficiales: /requests ===== */
vac.get("/requests", requireAuth, listRequests);
vac.get("/requests/count", requireAuth, countRequests);
vac.post("/requests", requireAuth, requireAdmin, createRequest);
vac.patch("/requests/:id/decide", requireAuth, requireAdmin, decideRequest);

/* ===== Aliases de compatibilidad: /vacations ===== */
vac.get("/vacations", requireAuth, listRequests);
vac.post("/vacations", requireAuth, requireAdmin, createRequest);
vac.post("/vacations/:id/approve", requireAuth, requireAdmin, (req: any, res) => {
  req.body = { ...(req.body || {}), approve: true };
  decideRequest(req, res);
});
vac.post("/vacations/:id/reject", requireAuth, requireAdmin, (req: any, res) => {
  req.body = { ...(req.body || {}), approve: false };
  decideRequest(req, res);
});

/* ============== Montaje doble: con prefijo y sin prefijo ============== */
// Lo que espera el gateway ("/vac/*")
app.use("/vac", vac);
// Alias sin prefijo por si el rewrite no aplica ("/requests", "/vacations", etc.)
app.use("/", vac);

/* ============== Start ============== */
const port = Number(process.env.PORT || 4004);
app.listen(port, () => console.log("Vacations-service on http://localhost:" + port));
