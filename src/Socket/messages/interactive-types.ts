import type {
  ContextInfo,
  Message_DocumentMessage,
  Message_ImageMessage,
  Message_InteractiveMessage_BloksWidget,
  Message_InteractiveMessage_CarouselMessage_CarouselCardType,
  Message_InteractiveMessage_CollectionMessage,
  Message_InteractiveMessage_Footer,
  Message_InteractiveMessage_ShopMessage_Surface,
  Message_LocationMessage,
  Message_ProductMessage,
  Message_VideoMessage,
  UrlTrackingMap,
} from "../../../WAProto";

type Loose<T extends string> = T | (string & {});

type OneOf<T> = {
  [K in keyof T]: { [P in K]: T[P] } & {
    [P in Exclude<keyof T, K>]?: undefined;
  };
}[keyof T];

export type NoneOf<T> = { [K in keyof T]?: undefined };

export interface Amount {
  value: number;
  offset: number;
}

export interface QuickReplyParams {
  display_text: string;
  id: string;
  disabled?: boolean;
}

export interface CtaUrlParams {
  display_text: string;
  url: string;
  merchant_url?: string;
  consented_users_url?: string;
  unconsented_users_url?: string;
}

export interface CtaCallParams {
  display_text: string;
  phone_number: string;
  id?: string;
}

export interface CtaCopyParams {
  display_text: string;
  copy_code: string;
  id?: string;
}

export type CtaAppParams = Omit<CtaUrlParams, "merchant_url">;

export interface CatalogParams {
  business_phone_number: string;
  catalog_product_id?: string;
  display_text?: string;
}

export interface OpenWebviewParams {
  title: string;
  link: { url: string };
}

export interface GalaxyMessageParams {
  flow_id: string;
  flow_cta: string;
  flow_message_version: string | number;
  flow_token?: string;
  flow_name?: string;
  flow_version_id?: string;
  flow_action?: Loose<"navigate" | "data_exchange">;
  flow_action_payload?: unknown;
  flow_data_endpoint?: string;
  flow_metadata?: {
    flow_name?: string;
    data_api_version?: string | number;
    [key: string]: unknown;
  };
  flow_json?: unknown;
  mode?: string;
  expire_time?: number;
  creation_source?: string;
}

export interface FormButtonParams {
  display_text?: string;
}

interface FormChoiceFields<Option> {
  variant: "mutuallyExclusive" | "multipleSelection";
  options: Option[];
  allow_custom_answer?: boolean;
  default_id?: string | string[];
  button?: string;
}

export interface FormOption {
  id: string;
  title: string;
}

export interface FormChoicePicker extends FormChoiceFields<FormOption> {
  id: string;
  component: "ChoicePicker";
  label: string;
}

export interface FormCompositePill extends FormChoiceFields<
  FormOption & {
    children?: (Omit<FormChoicePicker, "label"> & { label?: string })[];
  }
> {
  id: string;
  component: "CompositePillWithChoicePicker";
  label: string;
}

export interface FormInputFields {
  id: string;
  component: "InputFields";
  label: string;
  fields: {
    id: string;
    label: string;
    type: "text";
    required?: boolean;
    default?: string;
  }[];
  button?: string;
}

export interface FormRoot {
  id: string;
  component: "form";
  children: string[];
}

export type FormComponent =
  FormRoot | FormChoicePicker | FormCompositePill | FormInputFields;

export interface FormMessageParams {
  version: "2";
  payload: {
    type: "a2ui_form";
    data: {
      root: string;
      components: FormComponent[];
    };
  };
}

export type OrderStatus =
  | "pending"
  | "processing"
  | "partially_shipped"
  | "shipped"
  | "completed"
  | "canceled"
  | "payment_requested"
  | "preparing_to_ship"
  | "delivered"
  | "confirmed"
  | "delayed"
  | "out_for_delivery"
  | "failed"
  | "refunded";

export type OrderPaymentStatus = "pending" | "captured" | "failed";
export type OrderPaymentMethod = "confirm" | "payment_instruction";

export interface OrderItem {
  retailer_id?: string;
  product_id?: string;
  name: string;
  amount: Amount;
  quantity: number;
  isCustomItem?: boolean;
  isQuantitySet?: boolean;
  variant_info_list?: { name: string; value: string }[];
}

export interface Order {
  status: OrderStatus;
  items: OrderItem[];
  subtotal: Amount;
  tax?: Amount | null;
  shipping?: Amount | null;
  discount?: Amount | null;
}

export type PixKeyType = "CPF" | "CNPJ" | "EMAIL" | "PHONE" | "EVP";

export interface PixStaticCode {
  merchant_name: string;
  key: string;
  key_type: PixKeyType;
}

export interface PixDynamicCode {
  code: string;
  flow_type?: string;
}

export interface PaymentLink {
  uri: string;
  psp?: string;
}

export interface Boleto {
  digitable_line: string;
}

export interface OffsiteCardPay {
  last_four_digits: string;
}

export type UprIdentifierType =
  | "clabe"
  | "qris"
  | "phone_number"
  | "account_number"
  | "id_account_number"
  | "iban"
  | "fpsid"
  | "email"
  | "cbu"
  | "cvu"
  | "cci"
  | "branch_code"
  | "document_id"
  | "national_id"
  | "ruc"
  | "rut";

export interface UprPaymentAccount {
  account_type: "bank_account" | "digital_wallet" | "mobile_money" | "qr_code";
  identifier_type: UprIdentifierType;
  identifier_value: string;
  institution_name?: string;
  beneficiary_name?: string;
  additional_identifiers?: {
    identifier_type: UprIdentifierType;
    value: string;
  }[];
}

type Setting<T> = {
  [K in keyof T]: { type: K } & { [P in K]: T[P] };
}[keyof T];

export type PaymentSetting = Setting<{
  pix_static_code: PixStaticCode;
  pix_dynamic_code: PixDynamicCode;
  payment_link: PaymentLink;
  boleto: Boleto;
  offsite_card_pay: OffsiteCardPay;
  cards: { enabled: boolean };
  payment_gateway: Record<string, unknown>;
}>;

interface OrderDetailsBase {
  reference_id: string;
  type: Loose<"physical-goods">;
  currency: string;
  order_request_id?: string;
  additional_note?: string;
}

export interface OrderDetailsParams extends OrderDetailsBase {
  payment_type?: undefined;
  total_amount: Amount;
  payment_configuration?: Loose<"merchant_categorization_code">;
  payment_settings?: PaymentSetting[];
  external_payment_configurations?: {
    type: Loose<"payment_instruction">;
    payment_instruction?: string;
  }[];
  order?: Order;
  ordered_methods?: {
    method_key: string;
    rank?: number;
    is_default?: boolean;
  }[];
  rank_source?: string;
  referral?: "quick_reply" | "chat_attachment";
  br_receipt_and_state_enabled?: boolean;
  br_receipt_and_state_bubble_version?: number;
}

export interface UprPaymentRequestParams extends OrderDetailsBase {
  payment_type: "upr";
  total_amount?: Amount;
  payment_settings: Setting<{
    payment_account: UprPaymentAccount;
    payment_link: { uri: string };
  }>[];
}

export type ReviewAndPayParams = OrderDetailsParams | UprPaymentRequestParams;

export interface OrderUpdateParams {
  reference_id: string;
  payment_timestamp?: number;
  currency?: string;
  payment_status?: OrderPaymentStatus;
  payment_method?: OrderPaymentMethod;
  total_amount?: Amount;
  order?: Partial<Order>;
}

export type ReviewOrderParams = OrderUpdateParams & {
  order: Pick<Order, "status"> & Partial<Order>;
};
export type PaymentStatusParams = OrderUpdateParams & {
  payment_status: OrderPaymentStatus;
};
export type PaymentMethodParams = OrderUpdateParams & {
  payment_method: OrderPaymentMethod;
};

export interface OrderStatusImage {
  url?: string;
  mimetype?: string;
  jpeg_thumbnail?: string;
  media_key?: string;
  media_key_timestamp?: number;
  thumbnail_direct_path?: string;
  thumbnail_sha256?: string;
  thumbnail_enc_sha256?: string;
}

export interface OrderStatusParams {
  reference_id: string;
  order: {
    status: OrderStatus;
    items: (Pick<OrderItem, "name" | "quantity"> &
      Partial<OrderItem> & { image: OrderStatusImage })[];
    currency?: string;
    order_url?: string;
    shipping_method?: string;
    tracking?: {
      courier_name?: string;
      tracking_ref?: string;
      tracking_url?: string;
    };
    contact_info?: {
      email?: string;
      phone_number?: string;
      support_url?: string;
    };
    order_creator_surface?: Loose<"biz_inbox">;
  };
  payment?: { status: OrderPaymentStatus };
}

export interface PaymentRequestParams {
  display_text: string;
  payment_setting: Setting<{
    boleto: Boleto;
    pix_dynamic_code: PixDynamicCode;
    payment_link: PaymentLink;
    offsite_card_pay: OffsiteCardPay;
  }>;
}

export interface OfferPaymentAccountParams {
  payment_account: {
    account_type: "PIX";
    identifier_type: PixKeyType | Lowercase<PixKeyType>;
    identifier_value: string;
    holder_name?: string;
  };
}

export type BrPaymentStateParams = {
  payment_message_id: string;
  timestamp: number;
  status?:
    | "not_confirmed"
    | "marked_as_paid"
    | "not_paid_yet"
    | "pending"
    | "payment_sent"
    | "failed";
  actor?: "payer" | "requester" | "system";
  bank_name?: string;
  transaction_e2e_id?: string;
} & (
  | { receipt_message_id?: string; receipt_removed?: undefined }
  | { receipt_removed: true; receipt_message_id?: undefined }
);

export interface PaymentReminderTextParams {
  url?: string;
  pay_now_button_text?: string;
  title?: string;
  account_card?: string;
  amount_due?: string;
  amount_due_label?: string;
  due_date?: string;
  due_date_label?: string;
  is_overdue?: boolean;
}

export interface PaymentReminderDataParams {
  cta_action_url: string;
  due_date: string | number;
  amount_due: Amount;
  amount_due_currency: string;
  is_overdue?: boolean;
  days_overdue?: number;
  account_name?: string;
  card_number_last_4_digits?: string;
}

export type PaymentReminderParams =
  PaymentReminderTextParams | PaymentReminderDataParams;

interface BookingPlace {
  location: string;
  booking_url: string;
  phone_number: string;
}

export type BookingParams = {
  start_datetime: string;
  end_datetime?: string;
  booking_management_url?: string;
  description?: string;
  email?: string;
  display_text?: string;
  display_content?: {
    display_language?: string;
    display_meeting_type?: string;
    display_bottom_sheet_header?: string;
    display_add_to_calendar_cta_text?: string;
    display_view_on_maps_cta_text?: string;
    display_manage_booking_cta_text?: string;
    display_manage_booking_not_supported_text?: string;
    display_read_more?: string;
  };
} & {
  [K in keyof BookingPlace]: Pick<BookingPlace, K> & Partial<BookingPlace>;
}[keyof BookingPlace];

export interface ApiSignupParams {
  signup_id: string;
  display_text?: string;
  privacy_policy_url?: string;
}

export interface InappSignupParams {
  signup_id: string;
  subscription_timestamp: string | number;
  promo_code?: string;
  website_url?: string;
}

export interface InteractiveButtonParams {
  quick_reply: QuickReplyParams;
  cta_url: CtaUrlParams;
  cta_call: CtaCallParams;
  cta_copy: CtaCopyParams;
  cta_app: CtaAppParams;
  cta_catalog: CatalogParams;
  catalog_message: CatalogParams;
  open_webview: OpenWebviewParams;
  galaxy_message: GalaxyMessageParams;
  form_message: FormButtonParams;
  review_and_pay: ReviewAndPayParams;
  payment_info: OrderDetailsParams;
  review_order: ReviewOrderParams;
  order_status: OrderStatusParams;
  payment_status: PaymentStatusParams;
  payment_method: PaymentMethodParams;
  payment_request: PaymentRequestParams;
  payment_reminder: PaymentReminderParams;
  offer_payment_account: OfferPaymentAccountParams;
  br_payment_state: BrPaymentStateParams;
  booking_confirmation: BookingParams;
  booking_status: BookingParams;
  api_signup: ApiSignupParams;
  inapp_signup: InappSignupParams;
  call_permission_request: Record<string, unknown>;
  message_with_link_status: Record<string, unknown>;
}

export type InteractiveButtonName = keyof InteractiveButtonParams;

export type InteractiveButton<
  Name extends InteractiveButtonName = InteractiveButtonName,
> = {
  [K in Name]: Partial<
    InteractiveButtonParams[K]
  > extends InteractiveButtonParams[K]
    ? { name: K; params?: InteractiveButtonParams[K] }
    : { name: K; params: InteractiveButtonParams[K] };
}[Name];

export interface NativeFlowMessageParams extends Partial<FormMessageParams> {
  limited_time_offer?: {
    text?: string;
    expiration_time?: number;
  };
  bottom_sheet?: {
    in_thread_buttons_limit?: number;
    [key: string]: unknown;
  };
  mediaThumbnailConfiguration?: { useCustomVideoThumbnail?: boolean };
  smart_hydration_configuration?: { use_case: string };
  smart_hydration_use_case?: string;
  message_type?: Loose<"automated_greeting">;
  source?: Loose<"signup_deeplink">;
  signup_id?: string;
}

type MessageVersion = 0 | 1;

export interface NativeFlowPayload {
  buttons: InteractiveButton[];
  messageParams?: NativeFlowMessageParams;
  messageVersion?: MessageVersion;
}

interface InteractiveHeaderMedia {
  imageMessage: Message_ImageMessage;
  videoMessage: Message_VideoMessage;
  documentMessage: Message_DocumentMessage;
  locationMessage: Message_LocationMessage;
  productMessage: Message_ProductMessage;
  jpegThumbnail: Buffer;
}

export type InteractiveHeader = {
  title?: string;
  subtitle?: string;
  bloksWidget?: Message_InteractiveMessage_BloksWidget;
} & (OneOf<InteractiveHeaderMedia> | NoneOf<InteractiveHeaderMedia>);

export interface CarouselCard {
  header: OneOf<
    Pick<
      InteractiveHeaderMedia,
      "imageMessage" | "videoMessage" | "productMessage"
    >
  >;
  body?: { text: string };
  footer?: { text: string };
  nativeFlowMessage: NativeFlowPayload;
}

export interface CarouselPayload {
  cards: CarouselCard[];
  carouselCardType?: Message_InteractiveMessage_CarouselMessage_CarouselCardType;
  messageVersion?: MessageVersion;
}

export interface ShopPayload {
  id: string;
  surface: Message_InteractiveMessage_ShopMessage_Surface;
  messageVersion?: MessageVersion;
}

export type InteractiveContent = OneOf<{
  nativeFlowMessage: NativeFlowPayload;
  carouselMessage: CarouselPayload;
  shopStorefrontMessage: ShopPayload;
  collectionMessage: Message_InteractiveMessage_CollectionMessage;
}>;

export type InteractivePayload = {
  header?: InteractiveHeader;
  footer?: Message_InteractiveMessage_Footer;
  contextInfo?: ContextInfo;
  bloksWidget?: Message_InteractiveMessage_BloksWidget;
  urlTrackingMap?: UrlTrackingMap;
} & InteractiveContent;
