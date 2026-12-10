"use client";
import Link from "next/link";
import Script from "next/script";
import { useEffect, useState } from "react";
import "./demo.css";

type Product = { id: string; title: string; subtitle: string; amount: number };
type LogEntry = { time: string; title: string; detail: string; tone?: "ok" | "warn" | "err" };
type DemoOrder = {
  order_id: string;
  public_key: string;
  session_token: string;
  amount: number;
  reference: string;
  label?: string;
};
type OrderHistoryItem = {
  order_id: string;
  public_key: string;
  session_token: string;
  reference: string;
  amount: number;
  status: "open" | "paid" | "failed" | "pending";
  payment_id?: string;
  method?: string;
};

declare global {
  interface Window {
    NextPay?: new (options: Record<string, unknown>) => {
      open: () => void;
      close: () => void;
    };
  }
}

const products: Product[] = [
  { id: "starter", title: "NextPay Sticker & Card Kit", subtitle: "Quick order · ₹102.00", amount: 10200 },
  { id: "hoodie", title: "Developer Fleece Hoodie", subtitle: "Apparel · ₹1,499.00", amount: 149900 },
  { id: "pro", title: "Annual Cloud Sandbox License", subtitle: "Subscription · ₹4,999.00", amount: 499900 },
];

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export default function DemoStorefront() {
  const [selectedProduct, setSelectedProduct] = useState<string>(products[0].id);
  const [customTitle, setCustomTitle] = useState(products[0].title);
  const [customRupees, setCustomRupees] = useState("102.00");
  const [name, setName] = useState("Aarav Mehta");
  const [email, setEmail] = useState("aarav@example.com");
  const [contact, setContact] = useState("9876543210");
  const [apiKey, setApiKey] = useState("");
  const [sdkReady, setSdkReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [workspaceInfo, setWorkspaceInfo] = useState<{ signedIn: boolean; merchantName: string | null }>({
    signedIn: false,
    merchantName: null,
  });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [orders, setOrders] = useState<OrderHistoryItem[]>([]);
  const [receipt, setReceipt] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    void fetch("/api/demo/checkout", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (info && typeof info.signedIn === "boolean") setWorkspaceInfo(info);
      })
      .catch(() => {});
  }, []);

  function pushLog(title: string, detail: string, tone?: LogEntry["tone"]) {
    const time = new Date().toLocaleTimeString("en-IN", { hour12: false });
    setLogs((prev) => [{ time, title, detail, tone }, ...prev].slice(0, 12));
  }

  function pickProduct(p: Product) {
    setSelectedProduct(p.id);
    setCustomTitle(p.title);
    setCustomRupees((p.amount / 100).toFixed(2));
  }

  function openCheckoutPopup(order: DemoOrder) {
    if (!window.NextPay) {
      throw new Error("NextPay SDK (/sdk/checkout.js) is still loading. Try again.");
    }

    const nextpay = new window.NextPay({
      key: order.public_key,
      order_id: order.order_id,
      session_token: order.session_token,
      name: workspaceInfo.merchantName || "Northstar Merch Store",
      description: order.reference || order.label || customTitle,
      prefill: { name, email, contact },
      handler: async function (response: {
        nextpay_order_id: string;
        nextpay_payment_id: string;
        nextpay_signature: string;
        method: string;
      }) {
        pushLog(
          "3. Payment callback received",
          `payment_id=${response.nextpay_payment_id} · method=${response.method}`,
          "ok"
        );
        const verifyRes = await fetch(
          `/api/demo/checkout?order_id=${encodeURIComponent(response.nextpay_order_id)}&payment_id=${encodeURIComponent(response.nextpay_payment_id)}`
        );
        const verified = await verifyRes.json();
        if (verifyRes.ok && verified.verified) {
          pushLog("4. Server verification passed", `verified=true · amount=${inr.format(verified.amount / 100)}`, "ok");
          setReceipt(verified);
          setOrders((prev) =>
            prev.map((item) =>
              item.order_id === order.order_id
                ? { ...item, status: "paid", payment_id: verified.payment_id, method: verified.method || response.method }
                : item
            )
          );
        } else {
          pushLog("4. Verification failed", verified.error || "Order not verified", "err");
        }
      },
      onFailure: function (err: { reason?: string }) {
        pushLog("Payment declined / failed", err?.reason || "Payment was not completed.", "warn");
        setOrders((prev) =>
          prev.map((item) => (item.order_id === order.order_id ? { ...item, status: "failed" } : item))
        );
      },
      onPending: function (info: { nextpay_payment_id?: string }) {
        pushLog("Payment pending", `attempt=${info?.nextpay_payment_id || "pending"}`, "warn");
        setOrders((prev) =>
          prev.map((item) => (item.order_id === order.order_id ? { ...item, status: "pending" } : item))
        );
      },
      modal: {
        ondismiss: function () {
          pushLog("Popup closed", "Customer closed the checkout window before completing payment.", "warn");
        },
      },
    });

    pushLog("Opening NextPay modal", "Select UPI QR (scan with phone), UPI ID, Card (OTP), Netbanking, Wallet, EMI, or Pay Later.");
    nextpay.open();
  }

  async function handlePayNow() {
    if (busy) return;
    const paise = Math.round(Number(customRupees) * 100);
    if (!Number.isSafeInteger(paise) || paise < 100) {
      pushLog("Validation", "Enter at least ₹1.00 to start checkout.", "err");
      return;
    }
    const orderTitle = customTitle.trim() || "NextPay Order";
    setBusy(true);
    setReceipt(null);
    pushLog("1. Creating order", `POST /api/demo/checkout (${inr.format(paise / 100)})`);

    try {
      const res = await fetch("/api/demo/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          amount: paise,
          reference: orderTitle,
          apiKey: apiKey.trim() || undefined,
        }),
      });
      const order: DemoOrder & { error?: string } = await res.json();
      if (!res.ok) throw new Error(order.error || "Failed to create order");

      setOrders((prev) => [
        {
          order_id: order.order_id,
          public_key: order.public_key,
          session_token: order.session_token,
          reference: order.label || orderTitle,
          amount: Number(order.amount),
          status: "open",
        },
        ...prev,
      ]);

      pushLog(
        "2. Order & session issued",
        `order_id=${order.order_id.slice(0, 18)}… · key=${order.public_key}`,
        "ok"
      );

      openCheckoutPopup({ ...order, reference: order.label || orderTitle });
    } catch (e) {
      pushLog("Checkout error", e instanceof Error ? e.message : "Could not start checkout", "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="demo-shell">
      <Script src="/sdk/checkout.js" strategy="afterInteractive" onReady={() => setSdkReady(true)} />
      <div className="demo-wrap">
        <header className="demo-header">
          <div className="demo-brand">
            <img src="/brand-icon.png" alt="" width={30} height={30} />
            <div>
              <strong>{workspaceInfo.merchantName || "NextPay Checkout"}</strong>
              <small>
                {workspaceInfo.signedIn
                  ? `Connected to ${workspaceInfo.merchantName} · payments & invoices save to your dashboard`
                  : "Live Storefront Checkout · Powered by /sdk/checkout.js"}
              </small>
            </div>
          </div>
          <div className="demo-nav-links">
            <Link href="/" className="demo-back">
              {workspaceInfo.signedIn ? "← Merchant Dashboard" : "Sign in to save to your workspace →"}
            </Link>
          </div>
        </header>

        <div className="demo-grid">
          <section className="demo-card" aria-labelledby="demo-order-title">
            <p className="demo-eyebrow">NEXTPAY CHECKOUT POPUP</p>
            <h1 id="demo-order-title">Create &amp; Pay Order</h1>
            <p className="demo-sub">
              Pick a preset item or enter any INR amount and click <b>Pay Now</b>. NextPay creates a server-signed order, opens the live modal popup over this page (with scannable UPI QR, Card OTP, Netbanking, Wallet, EMI &amp; Pay Later), and verifies the payment server-side.
            </p>

            <div className="demo-products">
              {products.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={selectedProduct === p.id ? "demo-product active" : "demo-product"}
                  onClick={() => pickProduct(p)}
                >
                  <div>
                    <strong>{p.title}</strong>
                    <small>{p.subtitle}</small>
                  </div>
                  <span>{inr.format(p.amount / 100)}</span>
                </button>
              ))}
            </div>

            <div className="demo-fields">
              <label>
                Order Description
                <input value={customTitle} onChange={(e) => setCustomTitle(e.target.value)} maxLength={160} />
              </label>
              <label>
                Amount (INR)
                <input
                  type="number"
                  min="1"
                  max="100000000"
                  step="0.01"
                  value={customRupees}
                  onChange={(e) => setCustomRupees(e.target.value)}
                />
              </label>
              <label>
                Customer Name
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </label>
              <label>
                Customer Contact
                <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={30} />
              </label>
            </div>

            <div className="demo-email-row">
              <label>
                Customer Email
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
              </label>
            </div>

            <details className="demo-key-box">
              <summary>Optional: route orders with a merchant secret key (`np_test_...`)</summary>
              <label>
                Merchant Secret Key (sent only to `/api/demo/checkout` on the server)
                <input
                  type="password"
                  placeholder="np_test_... (leave blank to use your signed-in workspace)"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </label>
            </details>

            <button
              type="button"
              className="demo-pay-btn"
              disabled={busy || !sdkReady}
              onClick={handlePayNow}
            >
              {!sdkReady ? "Loading Checkout SDK…" : busy ? "Starting Checkout…" : `Pay ${inr.format(Number(customRupees) || 0)} with NextPay`}
            </button>
          </section>

          <aside className="demo-side">
            <section className="demo-card" aria-label="Live order status">
              <p className="demo-eyebrow">VERIFICATION &amp; RECEIPTS</p>
              <h2>Order Status</h2>
              {receipt && (
                <div className="demo-verified-box" role="status">
                  <strong>✓ Payment Verified Server-Side</strong>
                  <p>Order <code>{String(receipt.order_id)}</code> · <b>{String(receipt.status)}</b></p>
                  <p>Payment <code>{String(receipt.payment_id)}</code> · {String(receipt.method)}</p>
                  <div className="demo-receipt-links">
                    <a href={`/checkout/${String(receipt.order_id)}`} target="_blank" rel="noreferrer">
                      Open Receipt ↗
                    </a>
                    {workspaceInfo.signedIn && <Link href="/">View in Dashboard &amp; Invoices →</Link>}
                  </div>
                </div>
              )}

              {orders.length > 0 && (
                <div className="demo-orders">
                  {orders.map((ord) => (
                    <div key={ord.order_id} className="demo-order-row">
                      <div>
                        <strong>{ord.reference}</strong>
                        <small>{inr.format(ord.amount / 100)} · <span className={`demo-status ${ord.status}`}>{ord.status}</span></small>
                      </div>
                      {ord.status === "paid" ? (
                        <a className="demo-order-btn" href={`/checkout/${ord.order_id}`} target="_blank" rel="noreferrer">
                          Receipt
                        </a>
                      ) : (
                        <button type="button" className="demo-order-btn" onClick={() => openCheckoutPopup(ord)}>
                          Pay
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <h3 className="demo-log-title">Integration Events</h3>
              <div className="demo-logs">
                {logs.length ? (
                  logs.map((item, idx) => (
                    <div key={idx} className={`demo-log ${item.tone || ""}`}>
                      <div className="demo-log-head">
                        <b>{item.title}</b>
                        <small>{item.time}</small>
                      </div>
                      <p>{item.detail}</p>
                    </div>
                  ))
                ) : (
                  <p className="demo-empty">No events yet. Click <b>Pay with NextPay</b> to open the popup.</p>
                )}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
