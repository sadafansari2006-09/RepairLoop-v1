export default function Privacy() {
  return (
    <div className="section">
      <div className="container" style={{ maxWidth: 760 }}>
        <div className="hero-eyebrow">Legal</div>
        <h1>Privacy Policy</h1>
        <p style={{ color: "var(--bark-soft)" }}>
          RepairLoop collects only the information needed to connect item owners with repair professionals.
        </p>
        <hr className="divider" style={{ margin: "32px 0" }} />
        <h3>Data we collect</h3>
        <p>
          Account credentials managed securely by Supabase Auth, profile details you choose to share, damaged item descriptions and photos stored in Supabase Storage, repair quotations, messages, reviews, and test-mode payment records.
        </p>
        <h3>Location privacy</h3>
        <p>
          Only approximate service locations are displayed publicly for repairer discovery. Private customer email addresses and phone numbers are never shown on public marketplace listings.
        </p>
        <h3>Payments</h3>
        <p>
          RepairLoop currently operates Razorpay in <strong>TEST MODE ONLY</strong>. No real payment card data is stored or charged by this application.
        </p>
      </div>
    </div>
  );
}
