import {
  Activity,
  BadgeDollarSign,
  BarChart3,
  Calendar,
  ClipboardList,
  Contact,
  FileBarChart,
  FileText,
  Filter,
  Handshake,
  History,
  Image,
  Inbox,
  KanbanSquare,
  Layers,
  LayoutDashboard,
  Crown,
  LifeBuoy,
  Megaphone,
  Plug,
  Radio,
  Send,
  Settings,
  ShoppingBag,
  Sparkles,
  Store,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";

const MAP: Record<string, LucideIcon> = {
  Activity,
  BadgeDollarSign,
  LayoutDashboard,
  Calendar,
  Megaphone,
  Contact,
  Users,
  Filter,
  ClipboardList,
  Handshake,
  History,
  Inbox,
  KanbanSquare,
  Layers,
  Sparkles,
  FileText,
  FileBarChart,
  Image,
  Workflow,
  BarChart3,
  Store,
  Plug,
  Radio,
  Send,
  Settings,
  ShoppingBag,
  Crown,
  LifeBuoy,
};

export function getNavIcon(name: string): LucideIcon {
  return MAP[name] ?? LayoutDashboard;
}

/** Nav item shape rendered by the shell (superset of the domain NavItem). */
export interface NavRenderItem {
  module: string;
  label: string;
  icon: string;
}

/**
 * Web-only nav entries injected into a section by its label. Kept here (not in
 * @nv/domain) so pages without a domain module can still appear in the sidebar.
 */
export const EXTRA_NAV_ITEMS: Record<string, NavRenderItem[]> = {
  PRINCIPAL: [
    { module: "tienda", label: "Tienda", icon: "ShoppingBag" },
    { module: "tareas", label: "Tareas", icon: "KanbanSquare" },
    { module: "cobros", label: "Cobros", icon: "BadgeDollarSign" },
    { module: "historial", label: "Historial", icon: "History" },
  ],
  "AUTOMATIZACIÓN": [
    { module: "publicador", label: "NV Publicador", icon: "Radio" },
    { module: "informes", label: "Informe semanal", icon: "FileBarChart" },
  ],
  SISTEMA: [
    { module: "plan", label: "Mi plan", icon: "Crown" },
    { module: "ayuda", label: "Centro de ayuda", icon: "LifeBuoy" },
    { module: "estado", label: "Estado del servicio", icon: "Activity" },
  ],
};
