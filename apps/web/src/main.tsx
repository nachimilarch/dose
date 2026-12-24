import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import './styles.css';
import './vivid.css';
import './logo.css';
import './app-polish.css';
import './legal.css';
import './navbar.css';
import './pricing.css';
import { startMotion } from './motion';
import { AuthProvider, useAuth } from './auth';
import { ToastProvider } from './components/ui';
import { Login, Signup } from './pages/Auth';
import { Shell } from './pages/Shell';
import { Home } from './pages/Home';
import { Compliance } from './pages/Compliance';
import { Setup, SetupPending } from './pages/Setup';
import { Landing } from './pages/Landing';
import { Legal } from './pages/Legal';
import { PUBLIC_PAGES } from './pages/Public';
import { Onboard } from './pages/Onboard';
import { Products } from './pages/Products';
import { Detailing } from './pages/Detailing';
import { Team } from './pages/Team';
import { Settings } from './pages/Settings';
import { PrivacyTools } from './pages/PrivacyTools';
import { BillingPage } from './pages/Billing';
import { Forgot, Reset, VerifyEmail } from './pages/Recover';
import { Account } from './pages/Account';
import { Doctors, Chemists } from './pages/Masters';
import { Holidays } from './pages/Holidays';
import { Visits } from './pages/Visits';
import { MyDay } from './pages/MyDay';
import { VisitFlow } from './pages/VisitFlow';
import { NeedsAddon } from './pages/AddonGate';
import { TwoStepRequired } from './components/TwoStep';
import { Attendance } from './pages/Attendance';
import { Claims } from './pages/Claims';
import { Targets } from './pages/Targets';
import { PlatformApp } from './pages/Platform';
import { Planning } from './pages/Planning';
import { Rcpa } from './pages/Rcpa';
import { Campaigns } from './pages/Campaigns';
import { Reassign } from './pages/Reassign';
import { Reports, SalesReports } from './pages/Reports';
import { LiveMap } from './pages/LiveMap';
import { Parties } from './pages/Parties';
import { Stock } from './pages/Stock';
import { Invoices } from './pages/Invoices';
import { Collections } from './pages/Collections';
import { Secondary } from './pages/Secondary';
import { Hr } from './pages/Hr';
import { MyPayslips } from './pages/MyPayslips';
import { Corrections } from './pages/Corrections';
import { Notifications } from './pages/Notifications';
import { Assistant } from './pages/Assistant';
import { Items } from './pages/Items';
import { Coverage } from './pages/Coverage';
import { Rollup } from './pages/Rollup';
import { ChemistCalls, ChemistCall } from './pages/ChemistCalls';


function Gate({ children }: { children: JSX.Element }) {
  const { me, loading } = useAuth();
  if (loading) return null;
  // Signed-out visitors to the root see the marketing site (dose.milarch.in); everything else asks them to sign in.
  if (!me) return window.location.pathname === '/' ? <Landing /> : <Navigate to="/login" replace />;
  // A new company finishes setup before its free trial starts: the admin is guided through it, the team waits.
  if (me.twoFactor?.mustSetUp) return <TwoStepRequired />;
  if (me.setupPending) return me.user.role === 'admin' ? children : <SetupPending />;
  return children;
}
/** In setup, the admin's home is the setup wizard. */
function HomeOrSetup() {
  const { me } = useAuth();
  return me?.setupPending ? <Navigate to="/setup" replace /> : <Home />;
}
function Managers({ children }: { children: JSX.Element }) {
  const { me } = useAuth();
  return me && me.user.role !== 'L1' ? children : <Navigate to="/" replace />;
}
function AdminOnly({ children }: { children: JSX.Element }) {
  const { me } = useAuth();
  return me?.user.role === 'admin' ? children : <Navigate to="/" replace />;
}

startMotion();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/platform/*" element={<PlatformApp />} />
            <Route path="/login" element={<Login />} />
            {['/terms', '/privacy', '/dpa', '/refund-policy', '/delivery', '/contact'].map((p) => <Route key={p} path={p} element={<Legal />} />)}
            {PUBLIC_PAGES.map((p) => <Route key={p.path} path={p.path} element={p.element} />)}
            <Route path="/signup" element={<Onboard />} />
            <Route path="/signup/form" element={<Signup />} />
            <Route path="/forgot" element={<Forgot />} />
            <Route path="/reset" element={<Reset />} />
            <Route path="/verify" element={<VerifyEmail />} />
            <Route path="/setup" element={<Gate><Onboard /></Gate>} />
            <Route path="/setup/classic" element={<Gate><Setup /></Gate>} />
            <Route element={<Gate><Shell /></Gate>}>
              <Route index element={<HomeOrSetup />} />
              <Route path="compliance" element={<NeedsAddon code="insights" feature="Compliance"><Compliance /></NeedsAddon>} />
              <Route path="products" element={<Products />} />
              <Route path="products/:id/detailing" element={<Detailing />} />
              <Route path="doctors" element={<Doctors />} />
              <Route path="chemists" element={<Chemists />} />
              <Route path="holidays" element={<Holidays />} />
              <Route path="day" element={<MyDay />} />
              <Route path="visit/:doctorId" element={<VisitFlow />} />
              <Route path="visits" element={<Visits />} />
              <Route path="attendance" element={<Attendance />} />
              <Route path="claims" element={<Claims />} />
              <Route path="targets" element={<NeedsAddon code="insights" feature="Targets"><Targets /></NeedsAddon>} />
              <Route path="planning" element={<Planning />} />
              <Route path="items" element={<Items />} />
              <Route path="coverage" element={<NeedsAddon code="insights" feature="Coverage"><Coverage /></NeedsAddon>} />
              <Route path="rollup" element={<NeedsAddon code="insights" feature="Roll-up"><Rollup /></NeedsAddon>} />
              <Route path="chemist-calls" element={<ChemistCalls />} />
              <Route path="chemist-call/:chemistId" element={<ChemistCall />} />
              <Route path="rcpa" element={<NeedsAddon code="insights" feature="RCPA"><Rcpa /></NeedsAddon>} />
              <Route path="campaigns" element={<NeedsAddon code="insights" feature="Campaigns"><Campaigns /></NeedsAddon>} />
              <Route path="secondary" element={<NeedsAddon code="insights" feature="Secondary sales"><Secondary /></NeedsAddon>} />
              <Route path="corrections" element={<Corrections />} />
              <Route path="payslips" element={<NeedsAddon code="payslips"><MyPayslips /></NeedsAddon>} />
              <Route path="notifications" element={<Notifications />} />
              <Route path="assistant" element={<NeedsAddon code="insights" feature="The AI assistant"><Assistant /></NeedsAddon>} />
              <Route path="reports" element={<Managers><NeedsAddon code="insights" feature="Reports"><Reports /></NeedsAddon></Managers>} />
              <Route path="map" element={<Managers><NeedsAddon code="insights" feature="Live map"><LiveMap /></NeedsAddon></Managers>} />
              <Route path="invoices" element={<Managers><NeedsAddon code="billing"><Invoices /></NeedsAddon></Managers>} />
              <Route path="sales-reports" element={<Managers><NeedsAddon code="billing"><SalesReports /></NeedsAddon></Managers>} />
              <Route path="stock" element={<Managers><NeedsAddon code="billing"><Stock /></NeedsAddon></Managers>} />
              <Route path="parties" element={<Managers><NeedsAddon code="billing"><Parties /></NeedsAddon></Managers>} />
              <Route path="payments" element={<NeedsAddon code="billing"><Collections /></NeedsAddon>} />
              <Route path="hr" element={<AdminOnly><NeedsAddon code="payslips"><Hr /></NeedsAddon></AdminOnly>} />
              <Route path="handover" element={<Managers><Reassign /></Managers>} />
              <Route path="account" element={<Account />} />
              <Route path="team" element={<Team />} />
              <Route path="billing" element={<AdminOnly><BillingPage /></AdminOnly>} />
              <Route path="settings" element={<AdminOnly><Settings /></AdminOnly>} />
              <Route path="privacy-tools" element={<AdminOnly><PrivacyTools /></AdminOnly>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>
);
