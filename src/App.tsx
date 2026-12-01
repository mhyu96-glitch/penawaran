import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useParams } from "react-router-dom";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import { AuthProvider } from "./contexts/SessionContext";
import Login from "./pages/Login";
import ProtectedRoute from "./components/ProtectedRoute";
import Profile from "./pages/Profile";
import SharedLayout from "./components/SharedLayout";
import ItemList from "./pages/ItemList";
import PublicQuoteView from "./pages/PublicQuoteView";
import PublicInvoiceView from "./pages/PublicInvoiceView";
import ClientPortal from "./pages/ClientPortal";
import { ThemeProvider } from "./components/ThemeProvider";
import ExpenseList from "./pages/ExpenseList";

// Glass Morphism Pages
import DashboardGlass from "./pages/DashboardGlass";
import QuoteListGlass from "./pages/QuoteListGlass";
import InvoiceListGlass from "./pages/InvoiceListGlass";
import GlassThemeHub from "./pages/GlassThemeHub";
import QuoteFormGlass from "./pages/QuoteFormGlass";
import InvoiceFormGlass from "./pages/InvoiceFormGlass";
import ClientListGlass from "./pages/ClientListGlass";
import { GlassErrorBoundary } from "./components/glass/GlassErrorBoundary";

// S11, Tahap 2 — code-split: halaman besar di-lazy() supaya tidak masuk
// chunk utama. Yang tetap eager hanya halaman kecil / yang dibutuhkan
// langsung (Index, Login, NotFound, Profile, ItemList, ExpenseList,
// halaman publik). Routing tidak diubah; fallback Suspense yang sudah ada
// (di bawah) yang tampil saat chunk halaman dimuat.
const Dashboard = lazy(() => import("./pages/Dashboard"));
const QuoteListSimple = lazy(() => import("./pages/QuoteListSimple"));
const QuoteView = lazy(() => import("./pages/QuoteView"));
const QuoteGenerator = lazy(() => import("./pages/QuoteGenerator"));
const ClientList = lazy(() => import("./pages/ClientList"));
const ClientDetail = lazy(() => import("./pages/ClientDetail"));
const InvoiceList = lazy(() => import("./pages/InvoiceList"));
const InvoiceGenerator = lazy(() => import("./pages/InvoiceGenerator"));
const InvoiceView = lazy(() => import("./pages/InvoiceView"));
const Reports = lazy(() => import("./pages/Reports"));
const ProfitabilityReports = lazy(() => import("./pages/ProfitabilityReports"));
const ExpenseReport = lazy(() => import("./pages/ExpenseReport"));
const ProfitLossReport = lazy(() => import("./pages/ProfitLossReport"));
const PartnerStatementReport = lazy(() => import("./pages/PartnerStatementReport"));
const ProjectList = lazy(() => import("./pages/ProjectList"));
const ProjectDetail = lazy(() => import("./pages/ProjectDetail"));
const ProjectCalendar = lazy(() => import("./pages/ProjectCalendar"));
const Automation = lazy(() => import("./pages/Automation"));
const RecurringInvoiceList = lazy(() => import("./pages/RecurringInvoiceList"));
const Settings = lazy(() => import("./pages/Settings"));
const ProjectPartnerPortal = lazy(() => import("./pages/ProjectPartnerPortal"));

// Lazy-loaded Borneo Etam GIS & Portfolio Modules (Zero initial bundle impact)
const CCTVCommandCenter = lazy(() => import("./pages/CCTVCommandCenter"));
const CCTVNVRDashboard = lazy(() => import("./pages/CCTVNVRDashboard"));
const PublicPortfolioMap = lazy(() => import("./pages/PublicPortfolioMap"));
const PublicWarrantyView = lazy(() => import("./pages/PublicWarrantyView"));

const queryClient = new QueryClient();

// Tahap 4 — kanonikalisasi rute: alias lama dialihkan (redirect) ke rute
// kanonik, bukan me-render komponen langsung. Rute berparameter butuh
// komponen kecil karena <Navigate> tidak bisa membaca :id sendiri.
// Catatan: di react-router v6, :id hanya cocok dengan segmen non-kosong,
// jadi id praktis selalu ada; guard !id di bawah hanya pengaman — bila
// id kosong, arahkan ke "/" (lebih aman daripada menampilkan NotFound
// untuk URL publik yang mungkin dibagikan).
const WarrantyRedirect = () => {
  const { id } = useParams();
  if (!id) return <Navigate to="/" replace />;
  return <Navigate to={`/garansi/${id}`} replace />;
};

const PortalProjectRedirect = () => {
  const { id } = useParams();
  if (!id) return <Navigate to="/" replace />;
  return <Navigate to={`/portal/proyek/${id}`} replace />;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <AuthProvider>
            <GlassErrorBoundary>
              <Suspense
                fallback={
                  <div className="flex min-h-screen items-center justify-center bg-background text-sm font-bold text-muted-foreground">
                    Memuat Modul Borneo Etam Command Center...
                  </div>
                }
              >
              <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/login" element={<Login />} />
              <Route path="/portfolio" element={<PublicPortfolioMap />} />
              <Route path="/garansi/:id" element={<PublicWarrantyView />} />
              <Route path="/warranty/:id" element={<WarrantyRedirect />} />
              <Route path="/quote/public/:id" element={<PublicQuoteView />} />
              <Route path="/invoice/public/:id" element={<PublicInvoiceView />} />
              <Route path="/portal/:accessKey" element={<ClientPortal />} />
              <Route path="/portal/proyek/:id" element={<ProjectPartnerPortal />} />
              <Route path="/portal/project/:id" element={<PortalProjectRedirect />} />
              
              <Route element={<ProtectedRoute />}>
                <Route element={<SharedLayout />}>
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/cctv-command" element={<CCTVCommandCenter />} />
                  <Route path="/cctv-nvr" element={<CCTVNVRDashboard />} />
                  <Route path="/nvr" element={<Navigate to="/cctv-nvr" replace />} />
                  <Route path="/map" element={<Navigate to="/cctv-command" replace />} />
                  <Route path="/quotes" element={<QuoteListSimple />} />
                  <Route path="/quote/new" element={<QuoteGenerator />} />
                  <Route path="/quotes/new" element={<Navigate to="/quote/new" replace />} />
                  <Route path="/quote/edit/:id" element={<QuoteGenerator />} />
                  <Route path="/quote/:id" element={<QuoteView />} />
                  <Route path="/profile" element={<Profile />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="/clients" element={<ClientList />} />
                  <Route path="/client/:id" element={<ClientDetail />} />
                  <Route path="/items" element={<ItemList />} />
                  <Route path="/invoices" element={<InvoiceList />} />
                  <Route path="/invoices/recurring" element={<RecurringInvoiceList />} />
                  <Route path="/invoice/new" element={<InvoiceGenerator />} />
                  <Route path="/invoices/new" element={<Navigate to="/invoice/new" replace />} />
                  <Route path="/invoice/edit/:id" element={<InvoiceGenerator />} />
                  <Route path="/invoice/:id" element={<InvoiceView />} />
                  <Route path="/expenses" element={<ExpenseList />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/reports/profitability" element={<ProfitabilityReports />} />
                  <Route path="/reports/expenses" element={<ExpenseReport />} />
                  <Route path="/reports/profit-loss" element={<ProfitLossReport />} />
                  <Route path="/reports/partner-statement" element={<PartnerStatementReport />} />
                  <Route path="/reports/partner-statement/:clientId" element={<PartnerStatementReport />} />
                  <Route path="/projects" element={<ProjectList />} />
                  <Route path="/project/:id" element={<ProjectDetail />} />
                  <Route path="/automation" element={<Automation />} />
                  <Route path="/calendar" element={<ProjectCalendar />} />
                  
                  {/* Glass Morphism Pages */}
                  <Route path="/glass" element={<GlassThemeHub />} />
                  <Route path="/dashboard-glass" element={<DashboardGlass />} />
                  <Route path="/quotes-glass" element={<QuoteListGlass />} />
                  <Route path="/quote-glass/new" element={<QuoteFormGlass />} />
                  <Route path="/quote-glass/edit/:id" element={<QuoteFormGlass />} />
                  <Route path="/quote-glass/:id" element={<QuoteFormGlass />} />
                  <Route path="/invoices-glass" element={<InvoiceListGlass />} />
                  <Route path="/invoice-glass/new" element={<InvoiceFormGlass />} />
                  <Route path="/invoice-glass/edit/:id" element={<InvoiceFormGlass />} />
                  <Route path="/invoice-glass/:id" element={<InvoiceFormGlass />} />
                  <Route path="/clients-glass" element={<ClientListGlass />} />
                </Route>
              </Route>

              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
            </Routes>
            </Suspense>
          </GlassErrorBoundary>
        </AuthProvider>
      </BrowserRouter>
      </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;