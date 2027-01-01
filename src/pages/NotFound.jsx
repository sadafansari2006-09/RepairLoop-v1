import { Link } from "react-router-dom";
import Button from "../components/Button";

export default function NotFound() {
  return (
    <div className="section">
      <div className="container" style={{ textAlign: "center", maxWidth: 560 }}>
        <div className="hero-eyebrow">404</div>
        <h1>Page not found</h1>
        <p style={{ color: "var(--bark-soft)", margin: "0 auto 28px" }}>
          This page doesn't exist — unlike your broken gadgets, we can't repair this URL.
        </p>
        <Button as={Link} to="/" variant="primary">
          Back to home
        </Button>
      </div>
    </div>
  );
}
