export interface DesktopUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  campusId: string;
  photoUrl: string | null;
}

export interface ApiResult<T = any> {
  ok: boolean;
  status: number;
  offline?: boolean;
  data: T;
}

export type ThemeMode = "system" | "light" | "dark";

export interface DesktopBridge {
  isDesktop: boolean;
  version: string;
  platform: string;
  apiBaseUrl: string;
  getSessionUser: () => Promise<DesktopUser | null>;
  sendOtp: (email: string) => Promise<{ ok: boolean; error?: string }>;
  verifyOtp: (email: string, otp: string) => Promise<{ ok: boolean; user?: DesktopUser; error?: string }>;
  startGoogleSignIn: () => Promise<{ ok: boolean }>;
  logout: () => Promise<{ ok: boolean }>;
  onAuthChanged: (cb: (user: DesktopUser | null) => void) => () => void;
  onAuthError: (cb: (err: string) => void) => () => void;
  api: <T = any>(path: string, init?: { method?: string; body?: unknown }) => Promise<ApiResult<T>>;
  getTheme: () => Promise<ThemeMode>;
  setTheme: (theme: ThemeMode) => Promise<ThemeMode>;
  getSystemDark: () => Promise<boolean>;
  onSystemThemeChanged: (cb: (isDark: boolean) => void) => () => void;
  onNavigate: (cb: (view: string) => void) => () => void;
  onCommandPalette: (cb: () => void) => () => void;
  onRefresh: (cb: () => void) => () => void;
  getOfflineSnapshot: () => Promise<any>;
  clearOfflineSnapshot: () => Promise<boolean>;
  refreshOfflineSnapshot: () => Promise<any>;
  onSnapshotUpdated: (cb: (snap: any) => void) => () => void;
  openExternal: (url: string) => Promise<boolean>;
  checkUpdates: () => Promise<{ ok: boolean; message?: string }>;
}

declare global {
  interface Window {
    campusfleetDesktop: DesktopBridge;
  }
}

export interface RideStop {
  id: string;
  name: string;
  latitude?: number;
  longitude?: number;
  order?: number;
  plannedTime: string | null;
  skipped?: boolean;
}

export interface PublicRide {
  hasRide: boolean;
  busId?: number | null;
  busNumber: string | null;
  busModel: string | null;
  registrationNo: string | null;
  shiftName: string | null;
  tripDate: string | null;
  departureTime: string | null;
  arrivalTime: string | null;
  direction?: string | null;
  routeName: string | null;
  routeColor?: string | null;
  myStopId: string | null;
  myStopLandmark?: string | null;
  home?: { latitude: number; longitude: number } | null;
  stops: RideStop[];
  conductor: { name: string | null; phone: string | null } | null;
  reservationStatus?: string | null;
  paymentPending?: { shiftName: string | null; date: string; departureTime: string | null; farePaise: number; shortPaise: number; cutoffAt: string } | null;
  interCampusNotice?: { title: string; originCampusName: string | null; destinationCampusName: string | null; returnDate?: string | null; returnDepartureTime?: string | null; pausedScopes?: string[] } | null;
}

export interface RideLive {
  status: "NO_RIDE" | "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "DELAYED";
  currentStopIndex: number | null;
  delayMinutes: number;
  boarded: boolean;
  seat: string | null;
  bus: { latitude: number; longitude: number; speedKmh: number; headingDeg: number; ageSeconds: number } | null;
  halt: { status: string; updatedAt: string } | null;
}

export interface DutyStop {
  stopId: string;
  order: number;
  name: string;
  latitude?: number;
  longitude?: number;
  riders?: number | null;
  skipped?: boolean;
}

export interface DutyTrip {
  id: string;
  status: string;
  currentStopIndex: number;
  bus: { id: number; busNumber: number; registrationNo: string; capacity: number; seatLayout?: string | null; totalRows?: number | null; teacherSeatsCount?: number | null; seatMap?: { v: 1; layout: string; rows: number; backBench: boolean; removed: string[] } | null };
  route: { id: string; name: string; stops: DutyStop[] } | null;
  shift: { id: string; name: string; startTime: string; endTime: string } | null;
  driverName: string | null;
  conductorName: string | null;
}

export interface DutyPassenger {
  reservationId: string;
  studentId: string;
  fullName: string;
  studentIdCode: string;
  boardingStopId: string;
  boardingStopName: string;
  seat: string | null;
  status: string;
  kind: "STUDENT" | "TEACHER";
}

export interface DutyHalt {
  studentId: string;
  studentName: string;
  latitude: number;
  longitude: number;
  status: string;
}

export interface CrewDutyResponse {
  me: { name: string; role: string; staffId: string | null };
  trips: DutyTrip[];
  trip: DutyTrip | null;
  manifest: DutyPassenger[];
  pendingHaltRequests: number;
  haltRequests?: DutyHalt[];
  busLocation?: { latitude: number; longitude: number; ageSeconds: number } | null;
  pastStopAlerts?: Array<{ studentId: string; fullName: string; expectedStopName: string; currentStopName: string }>;
}

export type ViewId =
  | "home"
  | "radar"
  | "pass"
  | "wallet"
  | "leave-early"
  | "crew-duty"
  | "crew-map"
  | "crew-seats"
  | "crew-halts"
  | "teacher-home"
  | "teacher-gates"
  | "teacher-schedule"
  | "teacher-commute"
  | "manager-fleet"
  | "manager-security"
  | "manager-payments"
  | "admin-users"
  | "admin-zones"
  | "campuses"
  | "inter-campus-trips"
  | "engineer-hardware"
  | "developer-errors"
  | "chat"
  | "alerts"
  | "settings";
