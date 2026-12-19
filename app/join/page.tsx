import DonationPicker from "@/components/DonationPicker";
import { DONATION_FUNDS, PENNY_PER_DAY, TIERS } from "@/lib/config";
import { formatCents } from "@/lib/format";
import { zeffyConfig } from "@/lib/zeffy";

export const metadata = { title: "Join — Membership" };
// Read ZEFFY_FORM_URL at request time so changing it doesn't need a rebuild.
export const dynamic = "force-dynamic";

export default function JoinPage() {
  const { formUrl } = zeffyConfig;
  return (
    <div className="narrow stack">
      <div>
        <h1>Become a member</h1>
        <p className="muted">
          Membership runs for one year.{" "}
          {TIERS.map((t) => `${t.name} ${formatCents(t.priceCents)}/yr`).join(" · ")}. Add {PENNY_PER_DAY.name} for{" "}
          {formatCents(PENNY_PER_DAY.priceCents)}/yr.
        </p>
        <p className="muted small">
          Payments are processed securely by Zeffy. To update your card or turn off auto-renewal later, sign in to your
          Zeffy account using the link in your receipt email.
        </p>
      </div>

      {formUrl ? (
        <>
          <iframe className="zeffy-form" src={formUrl} title="Membership form" allow="payment" />
          <p className="muted small">
            Form not loading? <a href={formUrl} target="_blank" rel="noopener noreferrer">Open it in a new tab ↗</a>
          </p>
        </>
      ) : (
        <p className="test-banner">The online membership form isn&apos;t set up yet. Please contact the council to join.</p>
      )}

      <section className="card">
        <h2>Optional donations</h2>
        <p className="muted">Donations are made directly on each organization&apos;s website (opens in a new tab).</p>
        {DONATION_FUNDS.map((f) => (
          <div key={f.id} className="fund">
            <h3>{f.name}</h3>
            <p className="muted">{f.description}</p>
            <DonationPicker fund={f} />
          </div>
        ))}
      </section>
    </div>
  );
}
