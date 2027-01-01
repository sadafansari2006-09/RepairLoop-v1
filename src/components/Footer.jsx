import { Link } from "react-router-dom";

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-col">
            <h4 style={{ fontFamily: "var(--font-serif)", fontSize: "1.2rem" }}>RepairLoop</h4>
            <p>Repair More. Replace Less. Connecting item owners with skilled local repair professionals.</p>
          </div>
          <div className="footer-col">
            <h4>Platform</h4>
            <ul>
              <li><Link to="/how-it-works">How it works</Link></li>
              <li><Link to="/repairers">Find repairers</Link></li>
              <li><Link to="/about">About</Link></li>
              <li><Link to="/register?role=repairer">Become a repairer</Link></li>
            </ul>
          </div>
          <div className="footer-col">
            <h4>Account & Legal</h4>
            <ul>
              <li><Link to="/login">Log in</Link></li>
              <li><Link to="/register">Create account</Link></li>
              <li><Link to="/privacy">Privacy Policy</Link></li>
              <li><Link to="/terms">Terms of Service</Link></li>
            </ul>
          </div>
          <div className="footer-col">
            <h4>Contact</h4>
            <ul>
              <li>hello@repairloop.com</li>
              <li>Mumbai, India</li>
            </ul>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} RepairLoop</span>
          <span>Repair More. Replace Less.</span>
        </div>
      </div>
    </footer>
  );
}
