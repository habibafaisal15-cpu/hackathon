export type Offer = {
  doctorId: string;
  doctorName: string;
  startAt: string;
  fullLabel: string;
  timeLabel: string;
  shortLabel: string;
  listLabel: string;
};

export type Draft = {
  action: "BOOK" | "RESCHEDULE" | "CANCEL";
  appointmentId: string | null;
  forChild: boolean;
  doctorId?: string | null;
  day?: string | null;
};

export type HistoryDTO = {
  id: string;
  action: string;
  summary: string;
  oldStart: string | null;
  newStart: string | null;
  createdAt: string;
};

export type AppointmentDTO = {
  id: string;
  status: string;
  reason: string | null;
  forChild: boolean;
  patientId: string;
  patientName: string;
  patientLabel: string;
  phone: string | null;
  walkIn: boolean;
  doctorId: string;
  doctorName: string;
  speciality: string;
  startAt: string;
  timeLabel: string;
  shortLabel: string;
  listLabel: string;
  fullLabel: string;
  history: HistoryDTO[];
};

export type PendingDTO = {
  id: string;
  type: "BOOK" | "RESCHEDULE" | "CANCEL";
  summary: string;
  doctorId: string;
  doctorName: string;
  startAt: string | null;
  appointmentId: string | null;
  fullLabel: string | null;
};

export type MessageDTO = {
  id: string;
  role: string;
  content: string;
  createdAt: string;
};

export type ChatResult = {
  statuses: string[];
  userMessage: MessageDTO | null;
  assistantMessage: MessageDTO;
  pending: PendingDTO | null;
  offers: Offer[];
  appointments: AppointmentDTO[];
  error: { code: string; message: string } | null;
};
