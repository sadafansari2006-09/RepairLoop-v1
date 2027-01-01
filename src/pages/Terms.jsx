export default function Terms() {
  return (
    <div className="section">
      <div className="container" style={{ maxWidth: 760 }}>
        <div className="hero-eyebrow">Legal</div>
        <h1>Terms of Service</h1>
        <p style={{ color: "var(--bark-soft)" }}>
          RepairLoop is a marketplace connecting customers with independent repair professionals.
        </p>
        <hr className="divider" style={{ margin: "32px 0" }} />
        <h3>Quotations & agreements</h3>
        <p>
          Quotations submitted by repairers represent estimated pricing and turnaround time. Accepting one quotation assigns that repairer and closes competing pending quotations.
        </p>
        <h3>AI assistant disclaimer</h3>
        <p>
          When enabled, AI-generated repair suggestions are strictly informational and are not guaranteed diagnoses. Always consult a qualified repair professional before attempting any electrical or mechanical repair.
        </p>
        <h3>Test-mode transactions</h3>
        <p>
          All payment workflows in this portfolio deployment run in Razorpay test mode and do not transfer real funds.
        </p>
      </div>
    </div>
  );
}
