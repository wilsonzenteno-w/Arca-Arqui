import { useEffect, useState } from "react";
import axios from "axios";
import { API } from "../lib/api";
import { useAuth } from "../lib/auth";

type Emp = {
  _id: string;
  ci: string;
  firstName: string;
  lastName: string;
  area: string;
  position: string;
  salary: number;
  status: "active"|"terminated";
  hireDate?: string;
  terminationDate?: string;
  notes?: string;
};

export default function AdminHr(){
  const token = localStorage.getItem("token") || "";
  const { user } = useAuth();
  const [rows, setRows] = useState<Emp[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string|null>(null);

  // Form alta rápida
  const [form, setForm] = useState({ ci:"", firstName:"", lastName:"", area:"", position:"", salary:"" });

  const auth = { headers: { Authorization: "Bearer " + token } };

  const load = async () => {
    setLoading(true); setErr(null);
    try {
      const r = await axios.get<Emp[]>(API + "/api/hr/employees", auth);
      setRows(r.data);
    } catch(e:any){
      setErr(e?.response?.data?.error || e?.message || "error");
    } finally {
      setLoading(false);
    }
  };

  const create = async () => {
    try {
      const payload = { ...form, salary: Number(form.salary) };
      await axios.post(API + "/api/hr/employees", payload, auth);
      setForm({ ci:"", firstName:"", lastName:"", area:"", position:"", salary:"" });
      load();
    } catch(e:any){
      alert(e?.response?.data?.error || e?.message || "error");
    }
  };

  const update = async (id: string, patch: Partial<Emp>) => {
    try {
      await axios.patch(API + `/api/hr/employees/${id}`, patch, auth);
      load();
    } catch(e:any){
      alert(e?.response?.data?.error || e?.message || "error");
    }
  };

  const terminate = async (id: string) => {
    if (!confirm("¿Dar de baja a este funcionario?")) return;
    try {
      await axios.post(API + `/api/hr/employees/${id}/terminate`, {}, auth);
      load();
    } catch(e:any){
      alert(e?.response?.data?.error || e?.message || "error");
    }
  };

  useEffect(()=>{ load(); /* eslint-disable-line */ },[]);

  return (
    <div className="container">
      <div className="hero">
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div>
            <div style={{ fontSize:14, color:"var(--muted)" }}>
              Bienvenido{user ? `, ${user.email}` : ""} — Gestión de Personal
            </div>
            <h1 style={{ margin:"6px 0 0" }}>Personal</h1>
          </div>
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? "Cargando…" : "Refrescar"}
          </button>
        </div>
      </div>

      {/* Alta rápida */}
      <div className="card" style={{ padding:16 }}>
        <h3 style={{ marginTop:0 }}>Alta de funcionario</h3>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(6,1fr)", gap:8 }}>
          <input placeholder="CI" value={form.ci} onChange={e=>setForm(f=>({...f,ci:e.target.value}))} />
          <input placeholder="Nombre" value={form.firstName} onChange={e=>setForm(f=>({...f,firstName:e.target.value}))} />
          <input placeholder="Apellido" value={form.lastName} onChange={e=>setForm(f=>({...f,lastName:e.target.value}))} />
          <input placeholder="Área" value={form.area} onChange={e=>setForm(f=>({...f,area:e.target.value}))} />
          <input placeholder="Cargo" value={form.position} onChange={e=>setForm(f=>({...f,position:e.target.value}))} />
          <input placeholder="Salario" type="number" value={form.salary} onChange={e=>setForm(f=>({...f,salary:e.target.value}))} />
        </div>
        <div style={{ marginTop:10 }}>
          <button className="btn btn-accent" onClick={create}>Dar de alta</button>
        </div>
      </div>

      {/* Tabla */}
      <div className="card" style={{ padding:16, marginTop:16 }}>
        <div style={{ display:"flex", justifyContent:"space-between" }}>
          <h3 style={{ margin:0 }}>Funcionarios</h3>
          {err && <div style={{ color:"var(--danger)" }}>Error: {err}</div>}
        </div>

        <div style={{ overflowX:"auto", marginTop:10 }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr>
                <th>CI</th><th>Nombre</th><th>Área</th><th>Cargo</th><th>Salario</th><th>Estado</th><th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.length===0 && (
                <tr><td colSpan={7} style={{ color:"var(--muted)", padding:12 }}>Sin registros.</td></tr>
              )}
              {rows.map((e)=>(
                <tr key={e._id}>
                  <td>{e.ci}</td>
                  <td>{e.firstName} {e.lastName}</td>
                  <td>{e.area}</td>
                  <td>{e.position}</td>
                  <td>${e.salary}</td>
                  <td>
                    <span className="badge" style={{ background: e.status==="active" ? "linear-gradient(135deg,#b7f7c3,#c7d2fe)" : "linear-gradient(135deg,#fecaca,#fca5a5)"}}>
                      {e.status}
                    </span>
                  </td>
                  <td style={{ display:"flex", gap:6 }}>
                    <button className="btn" onClick={()=>update(e._id, { salary: e.salary + 100 })}>+100</button>
                    <button className="btn" onClick={()=>update(e._id, { area: prompt("Área:", e.area) || e.area })}>Cambiar área</button>
                    <button className="btn" onClick={()=>update(e._id, { position: prompt("Cargo:", e.position) || e.position })}>Cambiar cargo</button>
                    {e.status==="active" ? (
                      <button className="btn" onClick={()=>terminate(e._id)}>Dar de baja</button>
                    ) : (
                      <button className="btn" disabled>Baja aplicada</button>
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
