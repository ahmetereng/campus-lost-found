import { useCallback, useEffect, useState } from "react";
import type { AccountInfo } from "@azure/msal-browser";
import { listItems, markReturned, type Filter, type Item } from "./api";
import { loginRequest, msal } from "./auth";
import { track } from "./analytics";
import { ItemCard } from "./components/ItemCard";
import { ReportForm } from "./components/ReportForm";

const TABS: { value: Filter; label: string }[] = [
  { value: "open", label: "Found items" },
  { value: "returned", label: "Returned" },
  { value: "mine", label: "My reports" },
];

export default function App({ account }: { account: AccountInfo | null }) {
  return (
    <>
      <header className="topbar">
        <div className="brand">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <span>Campus Lost &amp; Found</span>
        </div>
        {account ? (
          <div className="user">
            <span>{account.name ?? account.username}</span>
            <button className="btn btn-ghost" onClick={() => msal.logoutRedirect()}>
              Sign out
            </button>
          </div>
        ) : null}
      </header>
      <main>{account ? <Board /> : <Welcome />}</main>
      <footer>Azure + AWS multi-cloud demo · Term project</footer>
    </>
  );
}

function Welcome() {
  return (
    <section className="welcome">
      <h1>Lost something on campus?</h1>
      <p>
        Students post the items they find, with a photo and where they found them. Browse the list, spot your
        things and get them back.
      </p>
      <button className="btn btn-primary btn-lg" onClick={() => msal.loginRedirect(loginRequest)}>
        Sign in with Microsoft
      </button>
    </section>
  );
}

function Board() {
  const [filter, setFilter] = useState<Filter>("open");
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await listItems(filter));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load items.");
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  function changeFilter(next: Filter) {
    if (next === filter) return;
    setItems(null);
    setFilter(next);
  }

  // While a thumbnail is being made on AWS, refresh every few seconds.
  const processing = items?.some((i) => i.status === "processing") ?? false;
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [processing, load]);

  async function handleReturned(item: Item) {
    setBusyId(item.id);
    try {
      await markReturned(item.id);
      track("mark_returned", { category: item.category });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the item.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section>
      <div className="toolbar">
        <nav className="tabs" aria-label="Filter items">
          {TABS.map((t) => (
            <button key={t.value} className={filter === t.value ? "tab active" : "tab"} onClick={() => changeFilter(t.value)}>
              {t.label}
            </button>
          ))}
        </nav>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>
          + Report a found item
        </button>
      </div>

      {error && <p className="error">{error}</p>}
      {items === null && !error && <p className="muted center">Loading…</p>}
      {items?.length === 0 && (
        <p className="empty">
          {filter === "open" ? "Nothing waiting for its owner right now." : "No items here yet."}
        </p>
      )}

      <div className="grid">
        {items?.map((item) => (
          <ItemCard key={item.id} item={item} busy={busyId === item.id} onMarkReturned={handleReturned} />
        ))}
      </div>

      {showForm && (
        <ReportForm
          onClose={() => setShowForm(false)}
          onCreated={() => {
            setShowForm(false);
            if (filter === "returned") changeFilter("open");
            else void load();
          }}
        />
      )}
    </section>
  );
}
