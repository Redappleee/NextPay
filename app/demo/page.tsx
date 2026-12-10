"use client";
import Link from "next/link";
import Script from "next/script";
import { useState } from "react";
import "./demo.css";

type Product = { id: string; title: string; subtitle: string; amount: number };
type LogEntry = { time: string; title: string; detail: string; tone?: "ok" | "warn" | "err" };
type DemoOrder = {
  order_id: string;
  public_key: string;
  session_token: string;
  amount: number;
  reference: string;
};

declare global {
  interface Window {
    NextPay?: new (options: Record<string, unknown>) => {
      open: () => void;
      close: () => void;
      on: (event: string, cb: (payload: unknown) => void) => void;
    };
  }
}

const products: Product[] = [
  { id: "starter", title: "NextPay Sticker & Card Kit", subtitle: "Test order · ₹102.00", amount: 10200 },
  { id: "hoodie", title: "Developer Fleece Hoodie", subtitle: "Apparel · ₹1,499.00", amount: 149900 },
  { id: "pro", title: "Annual Cloud Sandbox License", subtitle: "Subscription · ₹4,999.00", amount: 499900 },
];

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export default function DemoStorefront() {
  const [selectedProduct, setSelectedProduct] = useState<string>(products[0].id);
  const [customRupees, setCustomRupees] = useState("102.00");
  const [name, setName] = useState("Aarav Mehta");
  const [email, setEmail] = useState("aarav@example.com");
  const [contact, setContact] = useState("9876543210");
  const [apiKey, setApiKey] = useState("");
  const [sdkReady, setSdkReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [receipt, setReceipt] = useState<Record<string, unknown> | null>(null);

  function pushLog(title: string, detail: string, tone?: LogEntry["tone"]) {
    const time = new Date().toLocaleTimeString("en-IN", { hour12: false });
    setLogs((prev) => [{ time, title, detail, tone }, ...prev].slice(0, 12));
  }

  function pickProduct(p: Product) {
    setSelectedProduct(p.id);
    setCustomRupees((p.amount / 100).toFixed(2));
  }

  async function handlePayNow() {
    if (busy) return;
    const paise = Math.round(Number(customRupees) * 100);
    if (!Number.isSafeInteger(paise) || paise < 100) {
      pushLog("Validation", "Enter at least ₹1.00 to start checkout.", "err");
      return;
    }
    const product = products.find((p) => p.id === selectedProduct);
    setBusy(true);
    setReceipt(null);
    pushLog("1. Creating order", `POST /api/demo/checkout (${inr.format(paise / 100)})`);

    try {
      const res = await fetch("/api/demo/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          amount: paise,
          reference: product ? product.title : "Custom Demo Order",
          apiKey: apiKey.trim() || undefined,
        }),
      });
      const order: DemoOrder & { error?: string } = await res.json();
      if (!res.ok) throw new Error(order.error || "Failed to create order");

      pushLog(
        "2. Order & session issued",
        `order_id=${order.order_id.slice(0, 18)}… · key=${order.public_key}`,
        "ok"
      );

      if (!window.NextPay) {
        throw new Error("NextPay SDK (/sdk/checkout.js) is still loading. Try again.");
      }

      const nextpay = new window.NextPay({
        key: order.public_key,
        order_id: order.order_id,
        session_token: order.session_token,
        name: "Northstar Merch Store",
        description: order.reference,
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
          } else {
            pushLog("4. Verification failed", verified.error || "Order not verified", "err");
          }
        },
        onFailure: function (err: { reason?: string }) {
          pushLog("Payment declined / failed", err?.reason || "Payment was not completed.", "warn");
        },
        onPending: function (info: { nextpay_payment_id?: string }) {
          pushLog("Payment pending", `attempt=${info?.nextpay_payment_id || "pending"}`, "warn");
        },
        modal: {
          ondismiss: function () {
            pushLog("Popup closed", "Customer closed the checkout window before completing payment.", "warn");
          },
        },
      });

      pushLog("Opening NextPay modal", "Waiting for payment selection inside iframe…");
      nextpay.open();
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
              <strong>Northstar Merch Store</strong>
              <small>External Storefront · Powered by NextPay Checkout SDK</small>
            </div>
          </div>
          <Link href="/" className="demo-back">← Back to NextPay Dashboard</Link>
        </header>

        <div className="demo-grid">
          <section className="demo-card" aria-labelledby="demo-order-title">
            <p className="demo-eyebrow">STEP 1 · SELECT ITEM</p>
            <h1 id="demo-order-title">Live Checkout SDK Demo</h1>
            <p className="demo-sub">
              Click <b>Pay Now with NextPay</b> to open the hosted payment gateway modal popup over this storefront, choose UPI / Card (with 3DS OTP) / Netbanking / Wallet / EMI / Pay Later, and verify the payment server-side.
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
                Customer Email
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
              </label>
              <label>
                Customer Contact
                <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={30} />
              </label>
            </div>

            <details className="demo-key-box">
              <summary>Optional: test with your own merchant secret key (`np_test_...`)</summary>
              <label>
                Merchant Secret Key (used only on `/api/demo/checkout` server)
                <input
                  type="password"
                  placeholder="np_test_... (leave blank to use your signed-in workspace or demo store)"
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

          <aside className="demo-card demo-telemetry" aria-label="Live SDK telemetry">
            <p className="demo-eyebrow">STEP 2 · LIVE CALLBACK & VERIFICATION LOG</p>
            <h2>Integration Events</h2>
            {receipt && (
              <div className="demo-verified-box" role="status">
                <strong>✓ Order Verified Server-Side</strong>
                <p>Order <code>{String(receipt.order_id)}</code> is marked <b>{String(receipt.status)}</b>.</p>
                <p>Payment <code>{String(receipt.payment_id)}</code> · {String(receipt.method)}</p>
              </div>
            )}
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
                <p className="demo-empty">No events yet. Click <b>Pay with NextPay</b> to trigger the live SDK flow.</p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
