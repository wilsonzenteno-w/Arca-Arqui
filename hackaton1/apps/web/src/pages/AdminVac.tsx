import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { API } from "../lib/api";
import { useAuth } from "../lib/auth";

type Vac = {
  _id: string;
  employeeId: string;
  days: number;
  startDate: string; // ISO
  endDate: string;   // ISO
  status: "pending" | "approved" | "denied";
  notes?: string;
  createdAt?: string;
};

type Employee = {
  _id: string;
  ci?: string;
  firstName: string;
  lastName: string;
  area: string;
  position: string;
  salary: number;
  status: "active" | "terminated";
  hireDate?: string;
};

export default function AdminVac() {
  const token = localStorage.getItem("token") || "";
  const { user } = useAuth();
  const auth = { headers: { Authorization: "Bearer " + token } };

  const [rows, setRows] = useState<Vac[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // empleados para el <select>
  const [emps, setEmps] = useState<Employee[]>([]);
  const [empsLoading, setEmpsLoading] = useState(false);

  // formulario
  const [form, setForm] = useState({
    employeeId: "",
    days: "15",
    startDate: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);

  const toISODate = (d: Date) =>
    new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString();

  const calcEndDateISO = (startISO: string, daysNum: number) => {
    const d0 = new Date(startISO);
    const d1 = new Date(d0);
    // días inclusivos => end = start + (days - 1)
    d1.setDate(d1.getDate() + Math.max(0, daysNum - 1));
    return { startNorm: toISODate(d0), endNorm: toISODate(d1) };
  };

  const computedEndDate = useMemo(() => {
    const daysNum = Number(form.days || 0);
    if (!form.startDate || !daysNum || daysNum <= 0) return "";
    const { endNorm } = calcEndDateISO(form.startDate, daysNum);
    // mostrar en fecha local
    return new Date(endNorm).toLocaleDateString();
  }, [form.startDate, form.days]);

  const loadRequests = async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await axios.get<Vac[]>(API + "/api/vac/requests", auth);
      setRows(r.data);
    } catch (e: any) {
      setErr(e?.response?.data?.error || e?.message || "error");
    } finally {
      setLoading(false);
    }
  };

  const loadEmployees = async () => {
    setEmpsLoading(true);
    try {
      // vía gateway → hr-svc
      const r = await axios.get<Employee[]>(API + "/api/hr/employees", auth);
      // sólo activos al inicio (puedes quitar el filtro si quieres ver todos)
      setEmps(r.data.filter(e => e.status === "active"));
    } catch (e: any) {
      console.error("Error cargando empleados:", e?.response?.data || e?.message);
    } finally {
      setEmpsLoading(false);
    }
  };

  const create = async () => {
    try {
      const daysNum = Number(form.days || 0);
      if (!form.employeeId || !form.startDate || daysNum <= 0) {
        alert("Completa: Empleado, Fecha inicio y Días (>0)");
        return;
      }
      setSaving(true);
      const { startNorm, endNorm } = calcEndDateISO(form.startDate, daysNum);

      await axios.post(
        API + "/api/vac/requests",
        {
          employeeId: form.employeeId,
          startDate: startNorm,
          endDate: endNorm,
          notes: form.notes || undefined,
        },
        auth
      );

      setForm({ employeeId: "", days: "15", startDate: "", notes: "" });
      await loadRequests();
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || "error";
      // muestra detalle si viene del backend (e.g., antigüedad < 1 año, saldo insuficiente)
      const detail = e?.response?.data?.detail;
      alert(detail ? `${msg}\n\nDetalle: ${detail}` : msg);
    } finally {
      setSaving(false);
    }
  };

  const decide = async (id: string, approve: boolean) => {
    try {
      const body: any = { approve };
      if (!approve) body.notes = prompt("Motivo de rechazo (opcional):") || "";
      await axios.patch(API + `/api/vac/requests/${id}/decide`, body, auth);
      loadRequests();
    } catch (e: any) {
      alert(e?.response?.data?.error || e?.message || "error");
    }
  };

  useEffect(() => {
    loadEmployees();
    loadRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selLabel = (e: Employee) =>
    `${e.firstName} ${e.lastName}${e.ci ? ` – CI ${e.ci}` : ""} (${e.area} / ${e.position})`;

  return (
    <div className="container">
      <div className="hero">
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div>
            <div style={{ fontSize:14, color:"var(--muted)" }}>
              Bienvenido{user ? `, ${user.email}` : ""} — Gestión de Vacaciones
            </div>
            <h1 style={{ margin:"6px 0 0" }}>Vacaciones</h1>
          </div>
          <button className="btn" onClick={() => { loadEmployees(); loadRequests(); }} disabled={loading || empsLoading}>
            {(loading || empsLoading) ? "Cargando…" : "Refrescar"}
          </button>
        </div>
      </div>

      <div className="card" style={{ padding:16 }}>
        <h3 style={{ marginTop:0 }}>Nueva solicitud</h3>

        <div style={{ display:"grid", gridTemplateColumns:"3fr 1fr 1fr 2fr", gap:8 }}>
          {/* SELECT DE EMPLEADOS */}
          <select
            value={form.employeeId}
            onChange={(e)=>setForm(f=>({...f, employeeId: e.target.value}))}
            disabled={empsLoading}
          >
            <option value="">{empsLoading ? "Cargando empleados…" : "Selecciona empleado"}</option>
            {emps.map(e => (
              <option key={e._id} value={e._id}>{selLabel(e)}</option>
            ))}
          </select>

          <input
            placeholder="Días"
            type="number"
            min={1}
            value={form.days}
            onChange={e=>setForm(f=>({...f, days: e.target.value}))}
          />
          <input
            placeholder="Fecha inicio"
            type="date"
            value={form.startDate}
            onChange={e=>setForm(f=>({...f, startDate: e.target.value}))}
          />
          <input
            placeholder="Notas (opcional)"
            value={form.notes}
            onChange={e=>setForm(f=>({...f, notes: e.target.value}))}
          />
        </div>

        {/* Preview de fecha fin */}
        <div style={{ marginTop:8, fontSize:13, color:"var(--muted)" }}>
          {form.startDate && form.days
            ? <>Fin estimado (incl.): <b>{computedEndDate || "—"}</b></>
            : <>Fin estimado (incl.): —</>}
        </div>

        <div style={{ marginTop:10 }}>
          <button className="btn btn-accent" onClick={create} disabled={saving}>
            {saving ? "Creando…" : "Crear solicitud"}
          </button>
        </div>
      </div>

      <div className="card" style={{ padding:16, marginTop:16 }}>
        <div style={{ display:"flex", justifyContent:"space-between" }}>
          <h3 style={{ margin:0 }}>Solicitudes</h3>
          {err && <div style={{ color:"var(--danger)" }}>Error: {err}</div>}
        </div>

        <div style={{ overflowX:"auto", marginTop:10 }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr>
                <th>Empleado</th>
                <th>Días</th>
                <th>Inicio</th>
                <th>Fin</th>
                <th>Estado</th>
                <th>Notas</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.length===0 && (
                <tr><td colSpan={7} style={{ color:"var(--muted)", padding:12 }}>Sin solicitudes.</td></tr>
              )}
              {rows.map(v=>(
                <tr key={v._id}>
                  <td>{v.employeeId}</td>
                  <td>{v.days}</td>
                  <td>{new Date(v.startDate).toLocaleDateString()}</td>
                  <td>{new Date(v.endDate).toLocaleDateString()}</td>
                  <td>
                    <span className="badge" style={{
                      background:
                        v.status==="approved" ? "linear-gradient(135deg,#b7f7c3,#c7d2fe)" :
                        v.status==="pending"  ? "linear-gradient(135deg,#fde68a,#c7d2fe)" :
                                                "linear-gradient(135deg,#fecaca,#fca5a5)"
                    }}>
                      {v.status}
                    </span>
                  </td>
                  <td style={{maxWidth:240, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis"}}>
                    {v.notes || "—"}
                  </td>
                  <td style={{ display:"flex", gap:6 }}>
                    {v.status==="pending" ? (
                      <>
                        <button className="btn" onClick={()=>decide(v._id, true)}>Aprobar</button>
                        <button className="btn" onClick={()=>decide(v._id, false)}>Rechazar</button>
                      </>
                    ) : (
                      <button className="btn" disabled>Sin acciones</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

      </div>
    </div>
  );
}
