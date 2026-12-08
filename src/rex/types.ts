//! The Rex control API (revision 31) shapes velo-web reads and sends. Field names follow
//! the server's Method Reference; optional fields are the ones the docs leave out.

export interface ClientInfo {
  id: string;
  reconnect_token: string;
  resumed?: boolean;
}

export interface Welcome {
  type: 'welcome';
  protocol: string;
  limits: { max_message_bytes: number };
  client?: ClientInfo;
  api_revision?: number;
  api_server_revision?: number;
  api_min_revision?: number;
}

export interface ResponseError {
  code: string;
  message: string;
  status: number;
}

export interface SessionEntry {
  session_id: string;
  label: string;
}

export interface BlockInfo {
  block_id: string | null;
  label?: string;
  creator_name?: string;
  flavor?: string;
  host_id?: string;
  owner?: string | null;
}

export interface SplitNode {
  split_id: string | null;
  direction: 'horizontal' | 'vertical';
  ratio: number;
  before: LayoutNode;
  after: LayoutNode;
}

export interface LayoutNode {
  rect: [number, number, number, number];
  block_id?: string | null;
  split?: SplitNode | null;
}

export interface Layer {
  layer_id: string | null;
  kind: 'tiled' | 'floating';
  bounds: [number, number, number, number];
  state?: string;
  layout: LayoutNode | null;
  blocks: BlockInfo[];
}

export interface Window {
  window_id: string | null;
  label?: string;
  focused_block_id?: string | null;
  zoomed_block_id?: string | null;
  tiled_zoomed_block_id?: string | null;
  layers: Layer[];
}

export interface View {
  revision: number;
  session_id: string | null;
  label?: string;
  active_window_id?: string | null;
  windows?: Window[] | null;
}

export interface DataTicket {
  session_id: string;
  block_id: string;
  data_ref_id: string;
  subprotocol?: string;
  ticket: string;
  expires_in_ms: number;
}

export interface BootstrapResult {
  client_id: string;
  server_status: Record<string, unknown>;
  attach_all: { sessions?: SessionEntry[] | null };
  selected_session: { session: SessionEntry; view: View } | null;
  attached_sessions?: { session: SessionEntry; view: View }[] | null;
  data_tickets?: DataTicket[] | null;
}

export type EventPayload = {
  type: string;
  payload?: Record<string, unknown>;
};

export const TERMINAL_CREATOR = 'com.superlogical.terminal';
export const TERMINAL_DATA_REF = 'terminal';
export const TERMINAL_SUBPROTOCOL = 'rex.data.terminal.v1';
export const CONTROL_SUBPROTOCOL = 'rex.control.v1';
/** The revision shapes in this file follow. */
export const API_REVISION = 31;
