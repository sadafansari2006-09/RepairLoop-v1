import { Suspense, lazy } from "react";
import { Routes, Route } from "react-router-dom";
import { AppProvider } from "./context/AppContext";

import MainLayout from "./layouts/MainLayout";
import DashboardLayout from "./layouts/DashboardLayout";
import AuthLayout from "./layouts/AuthLayout";

import Home from "./pages/Home";
import About from "./pages/About";
import HowItWorks from "./pages/HowItWorks";
import RepairCategory from "./pages/RepairCategory";
import Privacy from "./pages/Privacy";
import Terms from "./pages/Terms";
import NotFound from "./pages/NotFound";

import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";

// Code-split heavier dashboard, map & analytics routes
const Dashboard = lazy(() => import("./pages/Dashboard"));
const MyItems = lazy(() => import("./pages/MyItems"));
const CreateItem = lazy(() => import("./pages/CreateItem"));
const EditItem = lazy(() => import("./pages/EditItem"));
const ItemDetails = lazy(() => import("./pages/ItemDetails"));
const RepairRequests = lazy(() => import("./pages/RepairRequests"));
const RepairRequestDetails = lazy(() => import("./pages/RepairRequestDetails"));
const Profile = lazy(() => import("./pages/Profile"));
const DiscoverRepairers = lazy(() => import("./pages/DiscoverRepairers"));
const PublicRepairerProfile = lazy(() => import("./pages/PublicRepairerProfile"));
const Messages = lazy(() => import("./pages/Messages"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Payments = lazy(() => import("./pages/Payments"));
const Sustainability = lazy(() => import("./pages/Sustainability"));
const AiAssistant = lazy(() => import("./pages/AiAssistant"));

const RepairerDashboard = lazy(() => import("./pages/RepairerDashboard"));
const AvailableRequests = lazy(() => import("./pages/AvailableRequests"));
const MyQuotations = lazy(() => import("./pages/MyQuotations"));
const MyJobs = lazy(() => import("./pages/MyJobs"));
const JobDetails = lazy(() => import("./pages/JobDetails"));
const RepairerReviews = lazy(() => import("./pages/RepairerReviews"));
const RepairerProfile = lazy(() => import("./pages/RepairerProfile"));

function PageLoader() {
  return (
    <div className="rl-center-loader">
      <div className="rl-spinner" aria-label="Loading page" />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          {/* Public */}
          <Route element={<MainLayout />}>
            <Route path="/" element={<Home />} />
            <Route path="/about" element={<About />} />
            <Route path="/how-it-works" element={<HowItWorks />} />
            <Route path="/repairs/:category" element={<RepairCategory />} />
            <Route path="/repairers" element={<DiscoverRepairers />} />
            <Route path="/repairers/:id" element={<PublicRepairerProfile />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="*" element={<NotFound />} />
          </Route>

          {/* Auth */}
          <Route element={<AuthLayout />}>
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
          </Route>

          {/* Customer protected dashboard */}
          <Route element={<DashboardLayout role="customer" />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/my-items" element={<MyItems />} />
            <Route path="/create-item" element={<CreateItem />} />
            <Route path="/items/:id" element={<ItemDetails />} />
            <Route path="/items/:id/edit" element={<EditItem />} />
            <Route path="/repair-requests" element={<RepairRequests />} />
            <Route path="/repair-requests/:id" element={<RepairRequestDetails />} />
            <Route path="/messages" element={<Messages />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/payments" element={<Payments />} />
            <Route path="/sustainability" element={<Sustainability />} />
            <Route path="/ai-assistant" element={<AiAssistant />} />
            <Route path="/profile" element={<Profile />} />
          </Route>

          {/* Repairer protected dashboard */}
          <Route element={<DashboardLayout role="repairer" />}>
            <Route path="/repairer/dashboard" element={<RepairerDashboard />} />
            <Route path="/repairer/requests" element={<AvailableRequests />} />
            <Route path="/repairer/quotations" element={<MyQuotations />} />
            <Route path="/repairer/jobs" element={<MyJobs />} />
            <Route path="/repairer/jobs/:id" element={<JobDetails />} />
            <Route path="/repairer/messages" element={<Messages />} />
            <Route path="/repairer/notifications" element={<Notifications />} />
            <Route path="/repairer/earnings" element={<Sustainability />} />
            <Route path="/repairer/reviews" element={<RepairerReviews />} />
            <Route path="/repairer/profile" element={<RepairerProfile />} />
          </Route>
        </Routes>
      </Suspense>
    </AppProvider>
  );
}
