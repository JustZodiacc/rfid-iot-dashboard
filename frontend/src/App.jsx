import { useState } from "react";
import Login from "./login";
import Dashboard from "./Dashboard";
import { clearSession, getSession } from "./api";

export default function App() {
  const [session, setSession] = useState(getSession);
  const [notice, setNotice] = useState("");

  function signOut(message = "") {
    clearSession();
    setNotice(message);
    setSession(null);
  }

  if (!session) return <Login onLogin={setSession} notice={notice} />;
  return <Dashboard session={session} onSignOut={signOut} />;
}
