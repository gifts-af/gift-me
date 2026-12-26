export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  concierge: {
    Tables: {
      accounts: {
        Row: {
          access_requested_at: string | null;
          auto_topup_on: boolean | null;
          buyer_phone: string | null;
          concierge_access: boolean;
          costs_excluded: boolean;
          created_at: string;
          funding_mode: string;
          metrics_excluded: boolean;
          notes_tip_sent_at: string | null;
          notes_unpaid_reply_sent_at: string | null;
          notification_prefs: NonNullable<Json>;
          over_budget_pct: number;
          paid_features: boolean;
          stripe_customer_id: string | null;
          stripe_payment_method_id: string | null;
          updated_at: string;
          user_id: string;
          zinc_api_key_secret_id: string | null;
          zinc_connected_at: string | null;
          zinc_env: string | null;
          zinc_wallet_event_at: string | null;
          zinc_webhook_id: string | null;
          zinc_webhook_secret_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          access_requested_at?: string | null;
          auto_topup_on?: boolean | null;
          buyer_phone?: string | null;
          concierge_access?: boolean;
          costs_excluded?: boolean;
          created_at?: string;
          funding_mode?: string;
          metrics_excluded?: boolean;
          notes_tip_sent_at?: string | null;
          notes_unpaid_reply_sent_at?: string | null;
          notification_prefs?: NonNullable<Json>;
          over_budget_pct?: number;
          paid_features?: boolean;
          stripe_customer_id?: string | null;
          stripe_payment_method_id?: string | null;
          updated_at?: string;
          user_id?: string;
          zinc_api_key_secret_id?: string | null;
          zinc_connected_at?: string | null;
          zinc_env?: string | null;
          zinc_wallet_event_at?: string | null;
          zinc_webhook_id?: string | null;
          zinc_webhook_secret_id?: string | null;
        };
        Update: {
          access_requested_at?: string | null;
          auto_topup_on?: boolean | null;
          buyer_phone?: string | null;
          concierge_access?: boolean;
          costs_excluded?: boolean;
          created_at?: string;
          funding_mode?: string;
          metrics_excluded?: boolean;
          notes_tip_sent_at?: string | null;
          notes_unpaid_reply_sent_at?: string | null;
          notification_prefs?: NonNullable<Json>;
          over_budget_pct?: number;
          paid_features?: boolean;
          stripe_customer_id?: string | null;
          stripe_payment_method_id?: string | null;
          updated_at?: string;
          user_id?: string;
          zinc_api_key_secret_id?: string | null;
          zinc_connected_at?: string | null;
          zinc_env?: string | null;
          zinc_wallet_event_at?: string | null;
          zinc_webhook_id?: string | null;
          zinc_webhook_secret_id?: string | null;
        };
        Relationships: [];
      };
      action_links: {
        Row: {
          action: string;
          created_at: string;
          expires_at: string;
          id: string;
          inbound_message_id: string | null;
          notification_id: string | null;
          person_id: string | null;
          round_id: string | null;
          token_hash: string;
          updated_at: string;
          used_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          inbound_message_id?: string | null;
          notification_id?: string | null;
          person_id?: string | null;
          round_id?: string | null;
          token_hash: string;
          updated_at?: string;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          action?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          inbound_message_id?: string | null;
          notification_id?: string | null;
          person_id?: string | null;
          round_id?: string | null;
          token_hash?: string;
          updated_at?: string;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "action_links_inbound_message_id_fkey";
            columns: ["inbound_message_id"];
            isOneToOne: false;
            referencedRelation: "inbound_messages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "action_links_notification_id_fkey";
            columns: ["notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "action_links_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      app_settings: {
        Row: {
          description: string | null;
          key: string;
          updated_at: string;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          description?: string | null;
          key: string;
          updated_at?: string;
          value: NonNullable<Json>;
        };
        Update: {
          description?: string | null;
          key?: string;
          updated_at?: string;
          value?: NonNullable<Json>;
        };
        Relationships: [];
      };
      budget_defaults: {
        Row: {
          base_amount_cents: number;
          created_at: string;
          id: string;
          relationship: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          base_amount_cents: number;
          created_at?: string;
          id?: string;
          relationship: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          base_amount_cents?: number;
          created_at?: string;
          id?: string;
          relationship?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      budgets: {
        Row: {
          amount_cents: number | null;
          created_at: string;
          id: string;
          occasion_kind: string;
          person_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents?: number | null;
          created_at?: string;
          id?: string;
          occasion_kind: string;
          person_id: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          amount_cents?: number | null;
          created_at?: string;
          id?: string;
          occasion_kind?: string;
          person_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      capture_reads: {
        Row: {
          created_at: string;
          id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      captures: {
        Row: {
          created_at: string;
          id: string;
          note: string | null;
          page_title: string | null;
          person_id: string;
          screenshot_path: string | null;
          screenshot_type: string | null;
          source_url: string | null;
          status: string;
          text_excerpt: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          note?: string | null;
          page_title?: string | null;
          person_id: string;
          screenshot_path?: string | null;
          screenshot_type?: string | null;
          source_url?: string | null;
          status?: string;
          text_excerpt?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          note?: string | null;
          page_title?: string | null;
          person_id?: string;
          screenshot_path?: string | null;
          screenshot_type?: string | null;
          source_url?: string | null;
          status?: string;
          text_excerpt?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      card_session_starts: {
        Row: {
          created_at: string;
          id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      card_sessions: {
        Row: {
          created_at: string;
          failed_order_id: string | null;
          id: string;
          idea_ids: string[] | null;
          return_kind: string | null;
          return_person_id: string | null;
          round_id: string | null;
          stripe_customer_id: string;
          stripe_session_id: string;
          used_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          failed_order_id?: string | null;
          id?: string;
          idea_ids?: string[] | null;
          return_kind?: string | null;
          return_person_id?: string | null;
          round_id?: string | null;
          stripe_customer_id: string;
          stripe_session_id: string;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          failed_order_id?: string | null;
          id?: string;
          idea_ids?: string[] | null;
          return_kind?: string | null;
          return_person_id?: string | null;
          round_id?: string | null;
          stripe_customer_id?: string;
          stripe_session_id?: string;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "card_sessions_failed_order_id_fkey";
            columns: ["failed_order_id"];
            isOneToOne: false;
            referencedRelation: "orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "card_sessions_round_id_fkey";
            columns: ["round_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id"];
          },
        ];
      };
      cost_events: {
        Row: {
          cents: number;
          created_at: string;
          estimated: boolean;
          excluded: boolean;
          id: number;
          idea_run_id: string | null;
          kind: string;
          order_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          cents: number;
          created_at?: string;
          estimated: boolean;
          excluded?: boolean;
          id?: never;
          idea_run_id?: string | null;
          kind: string;
          order_id?: string | null;
        };
        Update: {
          cents?: number;
          created_at?: string;
          estimated?: boolean;
          excluded?: boolean;
          id?: never;
          idea_run_id?: string | null;
          kind?: string;
          order_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "cost_events_idea_run_id_fkey";
            columns: ["idea_run_id"];
            isOneToOne: false;
            referencedRelation: "idea_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cost_events_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "orders";
            referencedColumns: ["id"];
          },
        ];
      };
      gift_ideas: {
        Row: {
          arrive_by: string | null;
          created_at: string;
          delivery_days_max: number | null;
          delivery_days_min: number | null;
          est_shipping_cents: number;
          est_tax_cents: number;
          est_total_cents: number;
          first_party: boolean | null;
          goods_cents: number | null;
          handling_days_max: number | null;
          id: string;
          image_url: string | null;
          list_item_id: string | null;
          offer_id: string | null;
          over_budget: boolean;
          person_id: string | null;
          price_cents: number;
          product_url: string | null;
          rank: number;
          reason: string | null;
          retailer: string | null;
          retailer_product_id: string | null;
          round_id: string | null;
          seller_name: string | null;
          source: string;
          status: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          arrive_by?: string | null;
          created_at?: string;
          delivery_days_max?: number | null;
          delivery_days_min?: number | null;
          est_shipping_cents?: number;
          est_tax_cents?: number;
          est_total_cents: number;
          first_party?: boolean | null;
          goods_cents?: number | null;
          handling_days_max?: number | null;
          id?: string;
          image_url?: string | null;
          list_item_id?: string | null;
          offer_id?: string | null;
          over_budget?: boolean;
          person_id?: string | null;
          price_cents: number;
          product_url?: string | null;
          rank: number;
          reason?: string | null;
          retailer?: string | null;
          retailer_product_id?: string | null;
          round_id?: string | null;
          seller_name?: string | null;
          source?: string;
          status?: string;
          title: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          arrive_by?: string | null;
          created_at?: string;
          delivery_days_max?: number | null;
          delivery_days_min?: number | null;
          est_shipping_cents?: number;
          est_tax_cents?: number;
          est_total_cents?: number;
          first_party?: boolean | null;
          goods_cents?: number | null;
          handling_days_max?: number | null;
          id?: string;
          image_url?: string | null;
          list_item_id?: string | null;
          offer_id?: string | null;
          over_budget?: boolean;
          person_id?: string | null;
          price_cents?: number;
          product_url?: string | null;
          rank?: number;
          reason?: string | null;
          retailer?: string | null;
          retailer_product_id?: string | null;
          round_id?: string | null;
          seller_name?: string | null;
          source?: string;
          status?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "gift_ideas_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
          {
            foreignKeyName: "gift_ideas_round_person_fkey";
            columns: ["round_id", "person_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "person_id", "user_id"];
          },
        ];
      };
      gift_rounds: {
        Row: {
          approved_at: string | null;
          attempts: number;
          attention_reason: string | null;
          budget_cents: number | null;
          closed_at: string | null;
          created_at: string;
          delivered_at: string | null;
          emailed_balance_cents: number | null;
          heads_up_on: string | null;
          hold_count: number;
          id: string;
          last_emailed_reason: string | null;
          late: boolean;
          locked_until: string | null;
          next_action_at: string | null;
          occasion_date: string;
          occasion_id: string;
          occasion_year: number | null;
          person_id: string;
          seen_balance_cents: number | null;
          ship_by_deadline: string;
          status: Database["concierge"]["Enums"]["round_status"];
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          attempts?: number;
          attention_reason?: string | null;
          budget_cents?: number | null;
          closed_at?: string | null;
          created_at?: string;
          delivered_at?: string | null;
          emailed_balance_cents?: number | null;
          heads_up_on?: string | null;
          hold_count?: number;
          id?: string;
          last_emailed_reason?: string | null;
          late?: boolean;
          locked_until?: string | null;
          next_action_at?: string | null;
          occasion_date: string;
          occasion_id: string;
          occasion_year?: number | null;
          person_id: string;
          seen_balance_cents?: number | null;
          ship_by_deadline: string;
          status?: Database["concierge"]["Enums"]["round_status"];
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          approved_at?: string | null;
          attempts?: number;
          attention_reason?: string | null;
          budget_cents?: number | null;
          closed_at?: string | null;
          created_at?: string;
          delivered_at?: string | null;
          emailed_balance_cents?: number | null;
          heads_up_on?: string | null;
          hold_count?: number;
          id?: string;
          last_emailed_reason?: string | null;
          late?: boolean;
          locked_until?: string | null;
          next_action_at?: string | null;
          occasion_date?: string;
          occasion_id?: string;
          occasion_year?: number | null;
          person_id?: string;
          seen_balance_cents?: number | null;
          ship_by_deadline?: string;
          status?: Database["concierge"]["Enums"]["round_status"];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "gift_rounds_occasion_person_fkey";
            columns: ["occasion_id", "person_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "occasions";
            referencedColumns: ["id", "person_id", "user_id"];
          },
        ];
      };
      idea_runs: {
        Row: {
          cost_cents: number;
          finished_at: string | null;
          id: string;
          outcome: string | null;
          person_id: string;
          round_id: string | null;
          stage: string | null;
          started_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cost_cents?: number;
          finished_at?: string | null;
          id?: string;
          outcome?: string | null;
          person_id: string;
          round_id?: string | null;
          stage?: string | null;
          started_at?: string;
          user_id: string;
        };
        Update: {
          cost_cents?: number;
          finished_at?: string | null;
          id?: string;
          outcome?: string | null;
          person_id?: string;
          round_id?: string | null;
          stage?: string | null;
          started_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "idea_runs_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
          {
            foreignKeyName: "idea_runs_round_person_fkey";
            columns: ["round_id", "person_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "person_id", "user_id"];
          },
        ];
      };
      inbound_events: {
        Row: {
          created_at: string;
          id: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: never;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: never;
          user_id?: string;
        };
        Relationships: [];
      };
      inbound_messages: {
        Row: {
          body: string | null;
          capture_id: string | null;
          created_at: string;
          id: string;
          image_path: string | null;
          image_type: string | null;
          matched_person_id: string | null;
          status: string;
          subject: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body?: string | null;
          capture_id?: string | null;
          created_at?: string;
          id?: string;
          image_path?: string | null;
          image_type?: string | null;
          matched_person_id?: string | null;
          status?: string;
          subject?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          body?: string | null;
          capture_id?: string | null;
          created_at?: string;
          id?: string;
          image_path?: string | null;
          image_type?: string | null;
          matched_person_id?: string | null;
          status?: string;
          subject?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inbound_messages_capture_id_fkey";
            columns: ["capture_id"];
            isOneToOne: false;
            referencedRelation: "captures";
            referencedColumns: ["id"];
          },
        ];
      };
      inbound_seen: {
        Row: {
          created_at: string;
          provider_email_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          provider_email_id: string;
        };
        Update: {
          created_at?: string;
          provider_email_id?: string;
        };
        Relationships: [];
      };
      list_buy_checks: {
        Row: {
          bought_at: string | null;
          created_at: string;
          first_shown_max_cents: number | null;
          id: string;
          list_item_id: string | null;
          lookups: number;
          price_cents: number | null;
          product_url: string | null;
          reissued_at: string | null;
          retailer: string | null;
          retailer_product_id: string | null;
          shipping_cents: number | null;
          shown_max_cents: number | null;
          source: string;
          source_id: string | null;
          used_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          bought_at?: string | null;
          created_at?: string;
          first_shown_max_cents?: number | null;
          id?: string;
          list_item_id?: string | null;
          lookups?: number;
          price_cents?: number | null;
          product_url?: string | null;
          reissued_at?: string | null;
          retailer?: string | null;
          retailer_product_id?: string | null;
          shipping_cents?: number | null;
          shown_max_cents?: number | null;
          source?: string;
          source_id?: string | null;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          bought_at?: string | null;
          created_at?: string;
          first_shown_max_cents?: number | null;
          id?: string;
          list_item_id?: string | null;
          lookups?: number;
          price_cents?: number | null;
          product_url?: string | null;
          reissued_at?: string | null;
          retailer?: string | null;
          retailer_product_id?: string | null;
          shipping_cents?: number | null;
          shown_max_cents?: number | null;
          source?: string;
          source_id?: string | null;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      list_quotes: {
        Row: {
          fetched_at: string;
          key: string;
          quote: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          fetched_at?: string;
          key: string;
          quote: NonNullable<Json>;
        };
        Update: {
          fetched_at?: string;
          key?: string;
          quote?: NonNullable<Json>;
        };
        Relationships: [];
      };
      monthly_bills: {
        Row: {
          cents: number;
          month: string;
          vendor: string;
        };
        ComputedFields: never;
        Insert: {
          cents: number;
          month: string;
          vendor: string;
        };
        Update: {
          cents?: number;
          month?: string;
          vendor?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          channel: string;
          created_at: string;
          error: string | null;
          id: string;
          kind: string;
          message_id: string | null;
          person_id: string | null;
          provider_message_id: string | null;
          round_id: string | null;
          sent_at: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          channel?: string;
          created_at?: string;
          error?: string | null;
          id?: string;
          kind: string;
          message_id?: string | null;
          person_id?: string | null;
          provider_message_id?: string | null;
          round_id?: string | null;
          sent_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          channel?: string;
          created_at?: string;
          error?: string | null;
          id?: string;
          kind?: string;
          message_id?: string | null;
          person_id?: string | null;
          provider_message_id?: string | null;
          round_id?: string | null;
          sent_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      occasions: {
        Row: {
          created_at: string;
          day: number | null;
          deleted_at: string | null;
          enabled: boolean;
          id: string;
          kind: string;
          month: number | null;
          person_id: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          day?: number | null;
          deleted_at?: string | null;
          enabled?: boolean;
          id?: string;
          kind: string;
          month?: number | null;
          person_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          day?: number | null;
          deleted_at?: string | null;
          enabled?: boolean;
          id?: string;
          kind?: string;
          month?: number | null;
          person_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      order_addresses: {
        Row: {
          address_line1: string;
          address_line2: string | null;
          city: string;
          country: string;
          created_at: string;
          order_id: string;
          phone: string | null;
          recipient_first_name: string;
          recipient_last_name: string;
          state: string;
          updated_at: string;
          user_id: string;
          zip: string;
        };
        ComputedFields: never;
        Insert: {
          address_line1: string;
          address_line2?: string | null;
          city: string;
          country: string;
          created_at?: string;
          order_id: string;
          phone?: string | null;
          recipient_first_name: string;
          recipient_last_name: string;
          state: string;
          updated_at?: string;
          user_id: string;
          zip: string;
        };
        Update: {
          address_line1?: string;
          address_line2?: string | null;
          city?: string;
          country?: string;
          created_at?: string;
          order_id?: string;
          phone?: string | null;
          recipient_first_name?: string;
          recipient_last_name?: string;
          state?: string;
          updated_at?: string;
          user_id?: string;
          zip?: string;
        };
        Relationships: [
          {
            foreignKeyName: "order_addresses_order_id_user_id_fkey";
            columns: ["order_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "orders";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      orders: {
        Row: {
          address_owner_id: string | null;
          address_source: string | null;
          card_fee_bps: number | null;
          card_fee_fixed_cents: number | null;
          created_at: string;
          delivered_at: string | null;
          delivered_by: string | null;
          est_delivery_date: string | null;
          failed_after_close: boolean;
          failed_at: string | null;
          failure_code: string | null;
          failure_type: string | null;
          fee_cents: number;
          fee_part_ai_cents: number | null;
          fee_part_running_cents: number | null;
          final_charge_cents: number | null;
          funding_mode: string;
          gift_message: string | null;
          hold_reason: string | null;
          id: string;
          idea_id: string;
          idempotency_key: string;
          is_gift: boolean;
          list_buy: boolean;
          margin_cents: number | null;
          max_charge_cents: number | null;
          max_price_cents: number;
          merchant_order_id: string | null;
          packages: NonNullable<Json>;
          payment_method_id: string | null;
          placed_at: string | null;
          provider: string;
          provider_order_id: string | null;
          refund_cents: number | null;
          resolved: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents: number | null;
          status: string;
          subtotal_cents: number | null;
          tax_cents: number | null;
          total_cents: number | null;
          tracking_event_at: string | null;
          updated_at: string;
          user_id: string;
          zinc_fee_cents: number | null;
        };
        ComputedFields: never;
        Insert: {
          address_owner_id?: string | null;
          address_source?: string | null;
          card_fee_bps?: number | null;
          card_fee_fixed_cents?: number | null;
          created_at?: string;
          delivered_at?: string | null;
          delivered_by?: string | null;
          est_delivery_date?: string | null;
          failed_after_close?: boolean;
          failed_at?: string | null;
          failure_code?: string | null;
          failure_type?: string | null;
          fee_cents: number;
          fee_part_ai_cents?: number | null;
          fee_part_running_cents?: number | null;
          final_charge_cents?: number | null;
          funding_mode?: string;
          gift_message?: string | null;
          hold_reason?: string | null;
          id?: string;
          idea_id: string;
          idempotency_key?: string;
          is_gift?: boolean;
          list_buy?: boolean;
          margin_cents?: number | null;
          max_charge_cents?: number | null;
          max_price_cents: number;
          merchant_order_id?: string | null;
          packages?: NonNullable<Json>;
          payment_method_id?: string | null;
          placed_at?: string | null;
          provider?: string;
          provider_order_id?: string | null;
          refund_cents?: number | null;
          resolved?: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents?: number | null;
          status?: string;
          subtotal_cents?: number | null;
          tax_cents?: number | null;
          total_cents?: number | null;
          tracking_event_at?: string | null;
          updated_at?: string;
          user_id?: string;
          zinc_fee_cents?: number | null;
        };
        Update: {
          address_owner_id?: string | null;
          address_source?: string | null;
          card_fee_bps?: number | null;
          card_fee_fixed_cents?: number | null;
          created_at?: string;
          delivered_at?: string | null;
          delivered_by?: string | null;
          est_delivery_date?: string | null;
          failed_after_close?: boolean;
          failed_at?: string | null;
          failure_code?: string | null;
          failure_type?: string | null;
          fee_cents?: number;
          fee_part_ai_cents?: number | null;
          fee_part_running_cents?: number | null;
          final_charge_cents?: number | null;
          funding_mode?: string;
          gift_message?: string | null;
          hold_reason?: string | null;
          id?: string;
          idea_id?: string;
          idempotency_key?: string;
          is_gift?: boolean;
          list_buy?: boolean;
          margin_cents?: number | null;
          max_charge_cents?: number | null;
          max_price_cents?: number;
          merchant_order_id?: string | null;
          packages?: NonNullable<Json>;
          payment_method_id?: string | null;
          placed_at?: string | null;
          provider?: string;
          provider_order_id?: string | null;
          refund_cents?: number | null;
          resolved?: boolean;
          round_id?: string;
          ship_city?: string;
          ship_state?: string;
          ship_to?: string;
          shipping_cents?: number | null;
          status?: string;
          subtotal_cents?: number | null;
          tax_cents?: number | null;
          total_cents?: number | null;
          tracking_event_at?: string | null;
          updated_at?: string;
          user_id?: string;
          zinc_fee_cents?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "orders_idea_id_round_id_user_id_fkey";
            columns: ["idea_id", "round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_ideas";
            referencedColumns: ["id", "round_id", "user_id"];
          },
          {
            foreignKeyName: "orders_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      profile_facts: {
        Row: {
          active: boolean;
          category: string;
          changed_at: string;
          confirmed: boolean;
          created_at: string;
          id: string;
          person_id: string;
          source: string;
          source_id: string | null;
          updated_at: string;
          user_id: string;
          value: string;
          value_key: string | null;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          category: string;
          changed_at?: string;
          confirmed?: boolean;
          created_at?: string;
          id?: string;
          person_id: string;
          source: string;
          source_id?: string | null;
          updated_at?: string;
          user_id?: string;
          value: string;
          value_key?: never;
        };
        Update: {
          active?: boolean;
          category?: string;
          changed_at?: string;
          confirmed?: boolean;
          created_at?: string;
          id?: string;
          person_id?: string;
          source?: string;
          source_id?: string | null;
          updated_at?: string;
          user_id?: string;
          value?: string;
          value_key?: never;
        };
        Relationships: [];
      };
      questions: {
        Row: {
          answer: string | null;
          created_at: string;
          id: string;
          person_id: string;
          prompt: string;
          question_key: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          answer?: string | null;
          created_at?: string;
          id?: string;
          person_id: string;
          prompt: string;
          question_key?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          answer?: string | null;
          created_at?: string;
          id?: string;
          person_id?: string;
          prompt?: string;
          question_key?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      reactions: {
        Row: {
          created_at: string;
          fact_category: string | null;
          fact_value: string | null;
          id: string;
          note: string | null;
          order_id: string | null;
          rating: string;
          round_id: string;
          source: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          fact_category?: string | null;
          fact_value?: string | null;
          id?: string;
          note?: string | null;
          order_id?: string | null;
          rating: string;
          round_id: string;
          source: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          fact_category?: string | null;
          fact_value?: string | null;
          id?: string;
          note?: string | null;
          order_id?: string | null;
          rating?: string;
          round_id?: string;
          source?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reactions_order_id_round_id_user_id_fkey";
            columns: ["order_id", "round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "orders";
            referencedColumns: ["id", "round_id", "user_id"];
          },
          {
            foreignKeyName: "reactions_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      rejections: {
        Row: {
          created_at: string;
          id: string;
          idea_id: string | null;
          owned: boolean;
          reason_code: string;
          reason_text: string | null;
          round_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          idea_id?: string | null;
          owned?: boolean;
          reason_code: string;
          reason_text?: string | null;
          round_id: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          idea_id?: string | null;
          owned?: boolean;
          reason_code?: string;
          reason_text?: string | null;
          round_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "rejections_idea_id_round_id_user_id_fkey";
            columns: ["idea_id", "round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_ideas";
            referencedColumns: ["id", "round_id", "user_id"];
          },
          {
            foreignKeyName: "rejections_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      round_sends: {
        Row: {
          claimed_at: string | null;
          created_at: string;
          held_at: string | null;
          held_batch: string | null;
          round_id: string;
          step: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          claimed_at?: string | null;
          created_at?: string;
          held_at?: string | null;
          held_batch?: string | null;
          round_id: string;
          step: string;
          user_id: string;
        };
        Update: {
          claimed_at?: string | null;
          created_at?: string;
          held_at?: string | null;
          held_batch?: string | null;
          round_id?: string;
          step?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "round_sends_round_id_user_id_fkey";
            columns: ["round_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "gift_rounds";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      sales_tax_rates: {
        Row: {
          combined_rate_bps: number;
          effective_on: string;
          source: string;
          state_code: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          combined_rate_bps: number;
          effective_on: string;
          source: string;
          state_code: string;
          updated_at?: string;
        };
        Update: {
          combined_rate_bps?: number;
          effective_on?: string;
          source?: string;
          state_code?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      saved_gifts: {
        Row: {
          created_at: string;
          id: string;
          image_url: string | null;
          name: string;
          person_id: string;
          price_cents: number | null;
          product_url: string | null;
          retailer_product_id: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          image_url?: string | null;
          name: string;
          person_id: string;
          price_cents?: number | null;
          product_url?: string | null;
          retailer_product_id?: string | null;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          image_url?: string | null;
          name?: string;
          person_id?: string;
          price_cents?: number | null;
          product_url?: string | null;
          retailer_product_id?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      tick_heartbeats: {
        Row: {
          day: string;
          fanout_failed: number;
          finished_at: string | null;
          result: string | null;
          rounds_failed: number;
          started_at: string;
        };
        ComputedFields: never;
        Insert: {
          day: string;
          fanout_failed?: number;
          finished_at?: string | null;
          result?: string | null;
          rounds_failed?: number;
          started_at: string;
        };
        Update: {
          day?: string;
          fanout_failed?: number;
          finished_at?: string | null;
          result?: string | null;
          rounds_failed?: number;
          started_at?: string;
        };
        Relationships: [];
      };
      zinc_connect_attempts: {
        Row: {
          created_at: string;
          device_code: string;
          expires_at: string;
          interval_sec: number;
          polling_until: string | null;
          user_code: string;
          user_id: string;
          verification_url: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          device_code: string;
          expires_at: string;
          interval_sec: number;
          polling_until?: string | null;
          user_code: string;
          user_id: string;
          verification_url: string;
        };
        Update: {
          created_at?: string;
          device_code?: string;
          expires_at?: string;
          interval_sec?: number;
          polling_until?: string | null;
          user_code?: string;
          user_id?: string;
          verification_url?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      add_person: {
        Args: {
          p_address_line1?: string;
          p_address_line2?: string;
          p_anniversary_day?: number;
          p_anniversary_month?: number;
          p_birth_year?: number;
          p_birthday_day?: number;
          p_birthday_month?: number;
          p_city?: string;
          p_country?: string;
          p_google_contact_id?: string;
          p_kinds: string[];
          p_name: string;
          p_recipient_first_name?: string;
          p_recipient_last_name?: string;
          p_relationship: string;
          p_share_token?: string;
          p_state?: string;
          p_zip?: string;
        };
        Returns: string;
      };
      add_tick_counts: {
        Args: { p_at: string; p_day: string; p_rounds_failed: number };
        Returns: undefined;
      };
      answer_questions: {
        Args: { p_answers: Json; p_person_id: string };
        Returns: number;
      };
      approve_round: {
        Args: {
          p_lock: string;
          p_orders: Json;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: {
          address_owner_id: string | null;
          address_source: string | null;
          card_fee_bps: number | null;
          card_fee_fixed_cents: number | null;
          created_at: string;
          delivered_at: string | null;
          delivered_by: string | null;
          est_delivery_date: string | null;
          failed_after_close: boolean;
          failed_at: string | null;
          failure_code: string | null;
          failure_type: string | null;
          fee_cents: number;
          fee_part_ai_cents: number | null;
          fee_part_running_cents: number | null;
          final_charge_cents: number | null;
          funding_mode: string;
          gift_message: string | null;
          hold_reason: string | null;
          id: string;
          idea_id: string;
          idempotency_key: string;
          is_gift: boolean;
          list_buy: boolean;
          margin_cents: number | null;
          max_charge_cents: number | null;
          max_price_cents: number;
          merchant_order_id: string | null;
          packages: NonNullable<Json>;
          payment_method_id: string | null;
          placed_at: string | null;
          provider: string;
          provider_order_id: string | null;
          refund_cents: number | null;
          resolved: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents: number | null;
          status: string;
          subtotal_cents: number | null;
          tax_cents: number | null;
          total_cents: number | null;
          tracking_event_at: string | null;
          updated_at: string;
          user_id: string;
          zinc_fee_cents: number | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "orders";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      approve_round_orders: {
        Args: {
          p_list_buy: boolean;
          p_lock: string;
          p_orders: Json;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: {
          address_owner_id: string | null;
          address_source: string | null;
          card_fee_bps: number | null;
          card_fee_fixed_cents: number | null;
          created_at: string;
          delivered_at: string | null;
          delivered_by: string | null;
          est_delivery_date: string | null;
          failed_after_close: boolean;
          failed_at: string | null;
          failure_code: string | null;
          failure_type: string | null;
          fee_cents: number;
          fee_part_ai_cents: number | null;
          fee_part_running_cents: number | null;
          final_charge_cents: number | null;
          funding_mode: string;
          gift_message: string | null;
          hold_reason: string | null;
          id: string;
          idea_id: string;
          idempotency_key: string;
          is_gift: boolean;
          list_buy: boolean;
          margin_cents: number | null;
          max_charge_cents: number | null;
          max_price_cents: number;
          merchant_order_id: string | null;
          packages: NonNullable<Json>;
          payment_method_id: string | null;
          placed_at: string | null;
          provider: string;
          provider_order_id: string | null;
          refund_cents: number | null;
          resolved: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents: number | null;
          status: string;
          subtotal_cents: number | null;
          tax_cents: number | null;
          total_cents: number | null;
          tracking_event_at: string | null;
          updated_at: string;
          user_id: string;
          zinc_fee_cents: number | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "orders";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      begin_placing: {
        Args: {
          p_lock: string;
          p_orders: Json;
          p_round_id: string;
          p_today: string;
        };
        Returns: {
          address_owner_id: string | null;
          address_source: string | null;
          card_fee_bps: number | null;
          card_fee_fixed_cents: number | null;
          created_at: string;
          delivered_at: string | null;
          delivered_by: string | null;
          est_delivery_date: string | null;
          failed_after_close: boolean;
          failed_at: string | null;
          failure_code: string | null;
          failure_type: string | null;
          fee_cents: number;
          fee_part_ai_cents: number | null;
          fee_part_running_cents: number | null;
          final_charge_cents: number | null;
          funding_mode: string;
          gift_message: string | null;
          hold_reason: string | null;
          id: string;
          idea_id: string;
          idempotency_key: string;
          is_gift: boolean;
          list_buy: boolean;
          margin_cents: number | null;
          max_charge_cents: number | null;
          max_price_cents: number;
          merchant_order_id: string | null;
          packages: NonNullable<Json>;
          payment_method_id: string | null;
          placed_at: string | null;
          provider: string;
          provider_order_id: string | null;
          refund_cents: number | null;
          resolved: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents: number | null;
          status: string;
          subtotal_cents: number | null;
          tax_cents: number | null;
          total_cents: number | null;
          tracking_event_at: string | null;
          updated_at: string;
          user_id: string;
          zinc_fee_cents: number | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "orders";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      buy_direct_gift: {
        Args: {
          p_check_id: string;
          p_idea: Json;
          p_now: string;
          p_occasion_id: string;
          p_order: Json;
          p_person_id: string;
          p_round: Json;
          p_source: string;
          p_source_id: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      buy_list_gift: {
        Args: {
          p_check_id: string;
          p_idea: Json;
          p_list_item_id: string;
          p_now: string;
          p_occasion_id: string;
          p_order: Json;
          p_person_id: string;
          p_round: Json;
          p_user_id: string;
        };
        Returns: Json;
      };
      cancel_held: {
        Args: { p_context: string; p_round_id: string };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      card_charge_cents: {
        Args: {
          p_bps: number;
          p_fixed: number;
          p_goods_cents: number;
          p_margin: number;
          p_zinc_fee: number;
        };
        Returns: number;
      };
      card_margin_cents: { Args: Record<PropertyKey, never>; Returns: number };
      check_card_order: {
        Args: {
          a: Omit<
            Database["concierge"]["Tables"]["accounts"]["Row"],
            Database["concierge"]["Tables"]["accounts"]["ComputedFields"]
          >;
          p_caller: string;
          p_orders: Json;
        };
        Returns: undefined;
      };
      claim_access_request: { Args: { p_user_id: string }; Returns: string };
      claim_due_money_rounds: {
        Args: { p_now: string };
        Returns: {
          approved_at: string | null;
          attempts: number;
          attention_reason: string | null;
          budget_cents: number | null;
          closed_at: string | null;
          created_at: string;
          delivered_at: string | null;
          emailed_balance_cents: number | null;
          heads_up_on: string | null;
          hold_count: number;
          id: string;
          last_emailed_reason: string | null;
          late: boolean;
          locked_until: string | null;
          next_action_at: string | null;
          occasion_date: string;
          occasion_id: string;
          occasion_year: number | null;
          person_id: string;
          seen_balance_cents: number | null;
          ship_by_deadline: string;
          status: Database["concierge"]["Enums"]["round_status"];
          updated_at: string;
          user_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "gift_rounds";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      claim_due_rounds: {
        Args: { p_now: string };
        Returns: {
          approved_at: string | null;
          attempts: number;
          attention_reason: string | null;
          budget_cents: number | null;
          closed_at: string | null;
          created_at: string;
          delivered_at: string | null;
          emailed_balance_cents: number | null;
          heads_up_on: string | null;
          hold_count: number;
          id: string;
          last_emailed_reason: string | null;
          late: boolean;
          locked_until: string | null;
          next_action_at: string | null;
          occasion_date: string;
          occasion_id: string;
          occasion_year: number | null;
          person_id: string;
          seen_balance_cents: number | null;
          ship_by_deadline: string;
          status: Database["concierge"]["Enums"]["round_status"];
          updated_at: string;
          user_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "gift_rounds";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      claim_failure_notices: {
        Args: { p_round_id: string };
        Returns: string[];
      };
      claim_inbound_flag: {
        Args: { p_flag: string; p_user_id: string };
        Returns: boolean;
      };
      claim_round: {
        Args: { p_now: string; p_round_id: string };
        Returns: {
          approved_at: string | null;
          attempts: number;
          attention_reason: string | null;
          budget_cents: number | null;
          closed_at: string | null;
          created_at: string;
          delivered_at: string | null;
          emailed_balance_cents: number | null;
          heads_up_on: string | null;
          hold_count: number;
          id: string;
          last_emailed_reason: string | null;
          late: boolean;
          locked_until: string | null;
          next_action_at: string | null;
          occasion_date: string;
          occasion_id: string;
          occasion_year: number | null;
          person_id: string;
          seen_balance_cents: number | null;
          ship_by_deadline: string;
          status: Database["concierge"]["Enums"]["round_status"];
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "gift_rounds";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      claim_round_now: {
        Args: { p_now: string; p_round_id: string };
        Returns: {
          approved_at: string | null;
          attempts: number;
          attention_reason: string | null;
          budget_cents: number | null;
          closed_at: string | null;
          created_at: string;
          delivered_at: string | null;
          emailed_balance_cents: number | null;
          heads_up_on: string | null;
          hold_count: number;
          id: string;
          last_emailed_reason: string | null;
          late: boolean;
          locked_until: string | null;
          next_action_at: string | null;
          occasion_date: string;
          occasion_id: string;
          occasion_year: number | null;
          person_id: string;
          seen_balance_cents: number | null;
          ship_by_deadline: string;
          status: Database["concierge"]["Enums"]["round_status"];
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "gift_rounds";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      clear_rejected_addresses: {
        Args: { p_round_id: string };
        Returns: undefined;
      };
      clear_unfiled_inbound: {
        Args: Record<PropertyKey, never>;
        Returns: {
          image_path: string;
          message_id: string;
        }[];
      };
      close_reacted_rounds: { Args: { p_today: string }; Returns: number };
      cost_per_gift: { Args: { p_now: string }; Returns: Json };
      count_list_buy_lookup: {
        Args: { p_check_id: string; p_user_id: string };
        Returns: string;
      };
      delete_occasion: { Args: { p_occasion_id: string }; Returns: undefined };
      delivered_rounds_untold: {
        Args: Record<PropertyKey, never>;
        Returns: {
          round_id: string;
          user_id: string;
        }[];
      };
      drop_failed_order: {
        Args: {
          p_failed_order_id: string;
          p_lock: string;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      due_rounds: {
        Args: { p_now: string };
        Returns: {
          attention_reason: string;
          id: string;
          ship_by_deadline: string;
          status: Database["concierge"]["Enums"]["round_status"];
          user_id: string;
        }[];
      };
      enable_owner_rls: { Args: { p_table: unknown }; Returns: undefined };
      excluded_offers: {
        Args: { p_person_id: string; p_round_id: string };
        Returns: {
          list_item_id: string;
          product_id: string;
          retailer: string;
        }[];
      };
      excluded_products: { Args: { p_person_id: string }; Returns: string[] };
      fail_order: {
        Args: { p_failure_type: string; p_order_id: string };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      fail_order_row: {
        Args: {
          p_failure_type: string;
          p_order: Omit<
            Database["concierge"]["Tables"]["orders"]["Row"],
            Database["concierge"]["Tables"]["orders"]["ComputedFields"]
          >;
        };
        Returns: undefined;
      };
      file_inbound_message: {
        Args: { p_message_id: string; p_person_id: string; p_user_id: string };
        Returns: string;
      };
      finish_round: {
        Args: {
          p_heads_up_on: string;
          p_lock: string;
          p_next_action_at: string;
          p_round_id: string;
          p_status: Database["concierge"]["Enums"]["round_status"];
        };
        Returns: boolean;
      };
      finish_tick: {
        Args: {
          p_at: string;
          p_day: string;
          p_fanout_failed: number;
          p_result: string;
          p_rounds_failed: number;
        };
        Returns: undefined;
      };
      forget_inbound_images: {
        Args: { p_message_ids: string[] };
        Returns: undefined;
      };
      gate_held_orders: {
        Args: { p_reason: string; p_round_id: string };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      has_concierge_access: { Args: { p_user_id: string }; Returns: boolean };
      has_paid_features: { Args: { p_user_id: string }; Returns: boolean };
      has_unanswered_gift: { Args: { p_round_id: string }; Returns: boolean };
      health_snapshot: { Args: { p_now: string }; Returns: Json };
      held_rounds_for_user: {
        Args: { p_user_id: string };
        Returns: {
          approved_at: string | null;
          attempts: number;
          attention_reason: string | null;
          budget_cents: number | null;
          closed_at: string | null;
          created_at: string;
          delivered_at: string | null;
          emailed_balance_cents: number | null;
          heads_up_on: string | null;
          hold_count: number;
          id: string;
          last_emailed_reason: string | null;
          late: boolean;
          locked_until: string | null;
          next_action_at: string | null;
          occasion_date: string;
          occasion_id: string;
          occasion_year: number | null;
          person_id: string;
          seen_balance_cents: number | null;
          ship_by_deadline: string;
          status: Database["concierge"]["Enums"]["round_status"];
          updated_at: string;
          user_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "gift_rounds";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      hold_orders: {
        Args: { p_reason: string; p_round_id: string };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      inbound_count_today: { Args: { p_user_id: string }; Returns: number };
      launch_numbers: { Args: { p_now: string }; Returns: Json };
      list_buy_lookup_refusal: { Args: { p_user_id: string }; Returns: string };
      list_buy_round: {
        Args: {
          p_now: string;
          p_occasion_id: string;
          p_person_id: string;
          p_round: Json;
          p_user_id: string;
        };
        Returns: {
          lock: string;
          round_id: string;
        }[];
      };
      list_items_awaiting_delivery: {
        Args: { p_claims: Json };
        Returns: string[];
      };
      mark_delivered: {
        Args: { p_by: string; p_order_id: string; p_user_id: string };
        Returns: {
          applied: boolean;
          round_status: Database["concierge"]["Enums"]["round_status"];
        }[];
      };
      mark_unconfirmed: {
        Args: { p_order_id: string };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      may_store_file: { Args: { p_bucket: string }; Returns: boolean };
      occasion_budget_cents: {
        Args: { p_occasion_id: string };
        Returns: number;
      };
      occasions_for_people: {
        Args: { p_person_ids: string[] };
        Returns: {
          day: number;
          kind: string;
          month: number;
          person_id: string;
        }[];
      };
      order_by_reference: {
        Args: { p_order_id: string; p_user_id: string };
        Returns: {
          address_owner_id: string | null;
          address_source: string | null;
          card_fee_bps: number | null;
          card_fee_fixed_cents: number | null;
          created_at: string;
          delivered_at: string | null;
          delivered_by: string | null;
          est_delivery_date: string | null;
          failed_after_close: boolean;
          failed_at: string | null;
          failure_code: string | null;
          failure_type: string | null;
          fee_cents: number;
          fee_part_ai_cents: number | null;
          fee_part_running_cents: number | null;
          final_charge_cents: number | null;
          funding_mode: string;
          gift_message: string | null;
          hold_reason: string | null;
          id: string;
          idea_id: string;
          idempotency_key: string;
          is_gift: boolean;
          list_buy: boolean;
          margin_cents: number | null;
          max_charge_cents: number | null;
          max_price_cents: number;
          merchant_order_id: string | null;
          packages: NonNullable<Json>;
          payment_method_id: string | null;
          placed_at: string | null;
          provider: string;
          provider_order_id: string | null;
          refund_cents: number | null;
          resolved: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents: number | null;
          status: string;
          subtotal_cents: number | null;
          tax_cents: number | null;
          total_cents: number | null;
          tracking_event_at: string | null;
          updated_at: string;
          user_id: string;
          zinc_fee_cents: number | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "orders";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      order_is_given: {
        Args: { p_resolved: boolean; p_status: string };
        Returns: boolean;
      };
      product_given: {
        Args: {
          p_person_id: string;
          p_product_id: string;
          p_retailer: string;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: boolean;
      };
      prune_expired_action_links: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      prune_limit_rows: { Args: Record<PropertyKey, never>; Returns: number };
      prune_tracking_numbers: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      reaction_asked_on: { Args: { p_round_id: string }; Returns: string };
      reactions_due: {
        Args: { p_today: string };
        Returns: {
          round_id: string;
          user_id: string;
        }[];
      };
      recent_people: {
        Args: { p_limit: number };
        Returns: {
          person_id: string;
        }[];
      };
      reconcile_round: {
        Args: { p_context?: string; p_round_id: string };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      record_cost: {
        Args: {
          p_cents: number;
          p_estimated: boolean;
          p_idea_run_id?: string;
          p_kind: string;
          p_order_id?: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      record_outcomes: {
        Args: { p_results: Json; p_round_id: string };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      record_tracking: {
        Args: {
          p_est: string;
          p_event_at: string;
          p_order_id: string;
          p_packages: Json;
          p_shipped: boolean;
          p_user_id: string;
        };
        Returns: string;
      };
      reissue_list_buy_check: {
        Args: { p_old_check_id: string; p_user_id: string };
        Returns: string;
      };
      reject_round_ideas: {
        Args: {
          p_expect_more: boolean;
          p_facts: Json;
          p_list_gifts: boolean;
          p_lock: string;
          p_owned_idea_id?: string;
          p_reason_code: string;
          p_reason_text: string;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      release_access_request: {
        Args: { p_user_id: string };
        Returns: undefined;
      };
      release_failure_notices: {
        Args: { p_order_ids: string[]; p_round_id: string };
        Returns: undefined;
      };
      release_held_send: {
        Args: { p_batch: string; p_round_id: string; p_step: string };
        Returns: boolean;
      };
      release_round: {
        Args: { p_lock: string; p_round_id: string };
        Returns: boolean;
      };
      remove_card: { Args: { p_user_id: string }; Returns: string };
      remove_zinc_secrets: {
        Args: { p_api_key_secret_id: string; p_webhook_secret_id: string };
        Returns: undefined;
      };
      replace_failed_order: {
        Args: {
          p_failed_order_id: string;
          p_lock: string;
          p_order: Json;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: {
          address_owner_id: string | null;
          address_source: string | null;
          card_fee_bps: number | null;
          card_fee_fixed_cents: number | null;
          created_at: string;
          delivered_at: string | null;
          delivered_by: string | null;
          est_delivery_date: string | null;
          failed_after_close: boolean;
          failed_at: string | null;
          failure_code: string | null;
          failure_type: string | null;
          fee_cents: number;
          fee_part_ai_cents: number | null;
          fee_part_running_cents: number | null;
          final_charge_cents: number | null;
          funding_mode: string;
          gift_message: string | null;
          hold_reason: string | null;
          id: string;
          idea_id: string;
          idempotency_key: string;
          is_gift: boolean;
          list_buy: boolean;
          margin_cents: number | null;
          max_charge_cents: number | null;
          max_price_cents: number;
          merchant_order_id: string | null;
          packages: NonNullable<Json>;
          payment_method_id: string | null;
          placed_at: string | null;
          provider: string;
          provider_order_id: string | null;
          refund_cents: number | null;
          resolved: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents: number | null;
          status: string;
          subtotal_cents: number | null;
          tax_cents: number | null;
          total_cents: number | null;
          tracking_event_at: string | null;
          updated_at: string;
          user_id: string;
          zinc_fee_cents: number | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "orders";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      reprice_person_ideas: {
        Args: { p_person_id: string; p_rate_bps: number; p_user_id: string };
        Returns: number;
      };
      reserve_card_session: { Args: { p_user_id: string }; Returns: string };
      reshow_list_buy_check: {
        Args: {
          p_check_id: string;
          p_shown_max_cents: number;
          p_source: string;
          p_source_id: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      restore_rejected_ideas: {
        Args: { p_lock: string; p_now: string; p_round_id: string };
        Returns: {
          outcome: string;
          restored: number;
        }[];
      };
      round_candidates: {
        Args: { p_today: string };
        Returns: {
          budget_cents: number;
          day: number;
          kind: string;
          month: number;
          occasion_id: string;
          person_id: string;
          user_id: string;
        }[];
      };
      round_fail_count: { Args: { p_round_id: string }; Returns: number };
      round_idea_state: {
        Args: { p_round_id: string };
        Returns: {
          has_facts: boolean;
          paid: boolean;
          runs_left: boolean;
        }[];
      };
      rounds_missing_late_failure_email: {
        Args: Record<PropertyKey, never>;
        Returns: string[];
      };
      rounds_with_rejected_addresses: {
        Args: Record<PropertyKey, never>;
        Returns: string[];
      };
      runs_after_rejection: {
        Args: {
          p_facts: Json;
          p_list_gifts: boolean;
          p_now: string;
          p_round_id: string;
        };
        Returns: boolean;
      };
      save_budgets: {
        Args: { p_amounts: Json; p_person_id: string };
        Returns: undefined;
      };
      save_card: {
        Args: {
          p_customer: string;
          p_payment_method: string;
          p_session_id: string;
          p_user_id: string;
        };
        Returns: string;
      };
      save_ideas: {
        Args: { p_ideas: Json; p_run_id: string };
        Returns: number;
      };
      save_reaction: {
        Args: {
          p_fact_category: string;
          p_fact_value: string;
          p_note: string;
          p_order_id: string;
          p_rating: string;
          p_today: string;
          p_user_id: string;
        };
        Returns: string;
      };
      set_last_emailed_reason: {
        Args: { p_reason: string; p_round_id: string };
        Returns: undefined;
      };
      set_round_budget: {
        Args: {
          p_budget_cents: number;
          p_lock: string;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      setting_int: { Args: { p_key: string }; Returns: number };
      settle_order: {
        Args: {
          p_failure_type: string;
          p_order_id: string;
          p_price: Json;
          p_status: string;
          p_user_id: string;
        };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      shared_address_owner_to_tell: {
        Args: { p_round_id: string };
        Returns: string;
      };
      show_list_buy_check: {
        Args: {
          p_check_id: string;
          p_price_cents?: number;
          p_product_url?: string;
          p_retailer: string;
          p_retailer_product_id: string;
          p_shipping_cents?: number;
          p_shown_max_cents: number;
          p_user_id: string;
        };
        Returns: undefined;
      };
      skip_failed_round: {
        Args: {
          p_lock: string;
          p_round_id: string;
          p_shown_order_ids: string[];
          p_user_id: string;
        };
        Returns: Database["concierge"]["Enums"]["round_status"];
      };
      skip_open_rounds: {
        Args: { p_occasion_id: string; p_person_id: string };
        Returns: undefined;
      };
      stale_placing_orders: {
        Args: { p_now: string };
        Returns: {
          address_owner_id: string | null;
          address_source: string | null;
          card_fee_bps: number | null;
          card_fee_fixed_cents: number | null;
          created_at: string;
          delivered_at: string | null;
          delivered_by: string | null;
          est_delivery_date: string | null;
          failed_after_close: boolean;
          failed_at: string | null;
          failure_code: string | null;
          failure_type: string | null;
          fee_cents: number;
          fee_part_ai_cents: number | null;
          fee_part_running_cents: number | null;
          final_charge_cents: number | null;
          funding_mode: string;
          gift_message: string | null;
          hold_reason: string | null;
          id: string;
          idea_id: string;
          idempotency_key: string;
          is_gift: boolean;
          list_buy: boolean;
          margin_cents: number | null;
          max_charge_cents: number | null;
          max_price_cents: number;
          merchant_order_id: string | null;
          packages: NonNullable<Json>;
          payment_method_id: string | null;
          placed_at: string | null;
          provider: string;
          provider_order_id: string | null;
          refund_cents: number | null;
          resolved: boolean;
          round_id: string;
          ship_city: string;
          ship_state: string;
          ship_to: string;
          shipping_cents: number | null;
          status: string;
          subtotal_cents: number | null;
          tax_cents: number | null;
          total_cents: number | null;
          tracking_event_at: string | null;
          updated_at: string;
          user_id: string;
          zinc_fee_cents: number | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "orders";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      start_card_session: {
        Args: {
          p_customer: string;
          p_failed_order_id: string;
          p_idea_ids: string[];
          p_round_id: string;
          p_session_id: string;
          p_user_id: string;
        };
        Returns: string;
      };
      start_card_visit: {
        Args: {
          p_customer: string;
          p_failed_order_id: string;
          p_idea_ids: string[];
          p_return_kind: string;
          p_return_person_id: string;
          p_round_id: string;
          p_session_id: string;
          p_user_id: string;
        };
        Returns: string;
      };
      start_idea_run: {
        Args: {
          p_now: string;
          p_person_id: string;
          p_round_id: string;
          p_user_id: string;
        };
        Returns: {
          refusal: string;
          run_id: string;
        }[];
      };
      start_tick: { Args: { p_at: string; p_day: string }; Returns: undefined };
      store_cancel_order: {
        Args: {
          p_order_id: string;
          p_refund_cents: number;
          p_today: string;
          p_user_id: string;
        };
        Returns: {
          applied: boolean;
          round_status: Database["concierge"]["Enums"]["round_status"];
          was_placed: boolean;
        }[];
      };
      store_key: { Args: { p_retailer: string }; Returns: string };
      take_capture_read: { Args: { p_user_id: string }; Returns: string };
      take_direct_buy_check: {
        Args: { p_source: string; p_source_id: string; p_user_id: string };
        Returns: Json;
      };
      take_list_buy_check: {
        Args: { p_list_item_id: string; p_user_id: string };
        Returns: Json;
      };
      tax_cents: {
        Args: { p_price_cents: number; p_rate_bps: number };
        Returns: number;
      };
      tax_rate_bps: {
        Args: {
          p_owner_id: string;
          p_state: string;
          p_user_id: string;
          p_zip: string;
        };
        Returns: {
          rate_bps: number;
          source: string;
        }[];
      };
      tracking_candidates: {
        Args: { p_today: string };
        Returns: {
          delivery_days_max: number;
          est_delivery_date: string;
          failure_type: string;
          handling_days_max: number;
          occasion_date: string;
          occasion_kind: string;
          order_id: string;
          person_name: string;
          placed_at: string;
          refund_cents: number;
          resolved: boolean;
          round_id: string;
          sent_steps: string[];
          status: string;
          title: string;
          user_id: string;
        }[];
      };
      turn_off_concierge_access: {
        Args: { p_user_id: string };
        Returns: undefined;
      };
      untold_failures: { Args: { p_round_id: string }; Returns: string[] };
      untold_shipped_orders: {
        Args: Record<PropertyKey, never>;
        Returns: {
          delivery_days_max: number;
          est_delivery_date: string;
          failure_type: string;
          handling_days_max: number;
          occasion_date: string;
          occasion_kind: string;
          order_id: string;
          person_name: string;
          placed_at: string;
          refund_cents: number;
          resolved: boolean;
          round_id: string;
          sent_steps: string[];
          status: string;
          title: string;
          user_id: string;
        }[];
      };
      use_direct_buy_check: {
        Args: {
          p_check_id: string;
          p_source: string;
          p_source_id: string;
          p_user_id: string;
        };
        Returns: number;
      };
      use_list_buy_check: {
        Args: { p_check_id: string; p_list_item_id: string; p_user_id: string };
        Returns: number;
      };
      zinc_secrets: {
        Args: { p_user_id: string };
        Returns: {
          api_key: string;
          webhook_id: string;
          webhook_secret: string;
          zinc_env: string;
        }[];
      };
    };
    Enums: {
      round_status:
        | "scheduled"
        | "generating"
        | "awaiting_approval"
        | "ordered"
        | "delivered"
        | "complete"
        | "needs_address"
        | "needs_attention"
        | "skipped";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  lists: {
    Tables: {
      amazon_lookups: {
        Row: {
          created_at: string;
          id: number;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: never;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          id?: never;
          user_id?: string | null;
        };
        Relationships: [];
      };
      archived_gifts: {
        Row: {
          added_at: string;
          claimed_at: string;
          claimer_id: string | null;
          claimer_name: string;
          has_photo: boolean;
          id: string;
          image_url: string | null;
          list_id: string;
          name: string;
          position: number;
          price_cents: number;
          product_url: string | null;
          reveal_id: string;
        };
        ComputedFields: never;
        Insert: {
          added_at: string;
          claimed_at: string;
          claimer_id?: string | null;
          claimer_name: string;
          has_photo: boolean;
          id: string;
          image_url?: string | null;
          list_id: string;
          name: string;
          position: number;
          price_cents: number;
          product_url?: string | null;
          reveal_id: string;
        };
        Update: {
          added_at?: string;
          claimed_at?: string;
          claimer_id?: string | null;
          claimer_name?: string;
          has_photo?: boolean;
          id?: string;
          image_url?: string | null;
          list_id?: string;
          name?: string;
          position?: number;
          price_cents?: number;
          product_url?: string | null;
          reveal_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "archived_gifts_list_id_fkey";
            columns: ["list_id"];
            isOneToOne: false;
            referencedRelation: "lists";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "archived_gifts_reveal_id_fkey";
            columns: ["reveal_id"];
            isOneToOne: false;
            referencedRelation: "reveals";
            referencedColumns: ["id"];
          },
        ];
      };
      gift_claims: {
        Row: {
          claimed_at: string;
          claimer_id: string | null;
          claimer_name: string;
          for_order: boolean;
          item_id: string;
        };
        ComputedFields: never;
        Insert: {
          claimed_at?: string;
          claimer_id?: string | null;
          claimer_name: string;
          for_order?: boolean;
          item_id: string;
        };
        Update: {
          claimed_at?: string;
          claimer_id?: string | null;
          claimer_name?: string;
          for_order?: boolean;
          item_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "gift_claims_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: true;
            referencedRelation: "list_items";
            referencedColumns: ["id"];
          },
        ];
      };
      list_items: {
        Row: {
          added_at: string;
          asin: string | null;
          copied_from_item_id: string | null;
          copied_from_list_id: string | null;
          favorite: boolean;
          has_photo: boolean;
          id: string;
          image_url: string | null;
          list_id: string;
          match_key: string | null;
          name: string;
          note: string | null;
          position: number;
          price_cents: number;
          product_id: string | null;
          product_url: string | null;
          source: string;
          store_host: string | null;
          unavailable_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          added_at?: string;
          asin?: string | null;
          copied_from_item_id?: string | null;
          copied_from_list_id?: string | null;
          favorite?: boolean;
          has_photo?: boolean;
          id?: string;
          image_url?: string | null;
          list_id: string;
          match_key?: never;
          name: string;
          note?: string | null;
          position: number;
          price_cents: number;
          product_id?: string | null;
          product_url?: string | null;
          source?: string;
          store_host?: never;
          unavailable_at?: string | null;
        };
        Update: {
          added_at?: string;
          asin?: string | null;
          copied_from_item_id?: string | null;
          copied_from_list_id?: string | null;
          favorite?: boolean;
          has_photo?: boolean;
          id?: string;
          image_url?: string | null;
          list_id?: string;
          match_key?: never;
          name?: string;
          note?: string | null;
          position?: number;
          price_cents?: number;
          product_id?: string | null;
          product_url?: string | null;
          source?: string;
          store_host?: never;
          unavailable_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "list_items_list_id_fkey";
            columns: ["list_id"];
            isOneToOne: false;
            referencedRelation: "lists";
            referencedColumns: ["id"];
          },
        ];
      };
      lists: {
        Row: {
          created_at: string;
          id: string;
          last_cutoff: string | null;
          owner_id: string;
          share_token: string;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          last_cutoff?: string | null;
          owner_id?: string;
          share_token?: string;
          title?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          last_cutoff?: string | null;
          owner_id?: string;
          share_token?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      person_links: {
        Row: {
          buyer_id: string;
          created_at: string;
          list_id: string;
          person_id: string;
          share_token: string;
        };
        ComputedFields: never;
        Insert: {
          buyer_id: string;
          created_at?: string;
          list_id: string;
          person_id: string;
          share_token: string;
        };
        Update: {
          buyer_id?: string;
          created_at?: string;
          list_id?: string;
          person_id?: string;
          share_token?: string;
        };
        Relationships: [
          {
            foreignKeyName: "person_links_list_id_fkey";
            columns: ["list_id"];
            isOneToOne: false;
            referencedRelation: "lists";
            referencedColumns: ["id"];
          },
        ];
      };
      photo_deletions: {
        Row: {
          path: string;
          queued_at: string;
        };
        ComputedFields: never;
        Insert: {
          path: string;
          queued_at?: string;
        };
        Update: {
          path?: string;
          queued_at?: string;
        };
        Relationships: [];
      };
      photo_repairs: {
        Row: {
          attempts: number;
          gave_up_at: string | null;
          item_id: string;
          last_outcome: string | null;
          next_attempt_at: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          gave_up_at?: string | null;
          item_id: string;
          last_outcome?: string | null;
          next_attempt_at?: string;
        };
        Update: {
          attempts?: number;
          gave_up_at?: string | null;
          item_id?: string;
          last_outcome?: string | null;
          next_attempt_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "photo_repairs_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: true;
            referencedRelation: "list_items";
            referencedColumns: ["id"];
          },
        ];
      };
      reveals: {
        Row: {
          created_at: string;
          cutoff: string;
          email_claimed_at: string | null;
          first_day: string;
          id: string;
          kind: string;
          late: boolean;
          list_id: string;
          occasions: string[];
          owner_id: string;
          seen_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          cutoff: string;
          email_claimed_at?: string | null;
          first_day: string;
          id?: string;
          kind: string;
          late: boolean;
          list_id: string;
          occasions: string[];
          owner_id: string;
          seen_at?: string | null;
        };
        Update: {
          created_at?: string;
          cutoff?: string;
          email_claimed_at?: string | null;
          first_day?: string;
          id?: string;
          kind?: string;
          late?: boolean;
          list_id?: string;
          occasions?: string[];
          owner_id?: string;
          seen_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "reveals_list_id_fkey";
            columns: ["list_id"];
            isOneToOne: false;
            referencedRelation: "lists";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      active_link: {
        Args: { p_person_id: string };
        Returns: {
          list_id: string;
          owner_id: string;
        }[];
      };
      add_item: {
        Args: {
          p_confirm_likely: boolean;
          p_item_id: string;
          p_max_items: number;
          p_name: string;
          p_photo_url: string;
          p_price_cents: number;
          p_product_id: string;
          p_product_url: string;
        };
        Returns: {
          existing: Json;
          item_id: string;
          list_id: string;
          outcome: string;
        }[];
      };
      archived_ids: { Args: { p_list_id: string }; Returns: string[] };
      check_item_limit: { Args: { p_list_ids: string[] }; Returns: undefined };
      claim_for_order: {
        Args: { p_item_id: string; p_user_id: string };
        Returns: boolean;
      };
      claim_gift: {
        Args: { p_item_id: string; p_name: string; p_token: string };
        Returns: Json;
      };
      claim_holder: {
        Args: { p_item_id: string; p_user_id: string };
        Returns: string;
      };
      claim_reveal_email: { Args: { p_reveal_id: string }; Returns: Json };
      forget_photo_deletions: {
        Args: { p_paths: string[] };
        Returns: undefined;
      };
      get_shared_list: { Args: { p_token: string }; Returns: Json };
      hide_claim_emails: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      is_allowed_image_url: { Args: { p_url: string }; Returns: boolean };
      is_amazon_host: { Args: { p_host: string }; Returns: boolean };
      is_guessed_amazon_photo: { Args: { p_url: string }; Returns: boolean };
      item_shared: {
        Args: { p_item_id: string; p_person_id: string };
        Returns: boolean;
      };
      link_person: {
        Args: { p_person_id: string; p_token: string };
        Returns: undefined;
      };
      link_unlinked_person: {
        Args: { p_person_id: string; p_token: string };
        Returns: Json;
      };
      linked_people: {
        Args: { p_list_id: string };
        Returns: {
          buyer_id: string;
          linked_back: boolean;
          person_id: string;
        }[];
      };
      lists_to_reveal: {
        Args: { p_limit: number };
        Returns: {
          id: string;
          last_cutoff: string;
          owner_id: string;
        }[];
      };
      make_reveal: {
        Args: {
          p_after: string;
          p_before: string;
          p_cutoff: string;
          p_first: string;
          p_hold_after?: string;
          p_hold_claimers?: string[];
          p_kind: string;
          p_late: boolean;
          p_list_id: string;
          p_occasions: string[];
          p_only_claimers: string[];
        };
        Returns: Json;
      };
      mark_item_unavailable: {
        Args: { p_item_id: string; p_product_url: string };
        Returns: string;
      };
      mark_reveals_seen: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      match_key: { Args: { p_asin: string; p_url: string }; Returns: string };
      my_archive: { Args: Record<PropertyKey, never>; Returns: Json };
      owner_birthday: { Args: { p_token: string }; Returns: Json };
      owner_sizes: { Args: { p_token: string }; Returns: Json };
      person_list: { Args: { p_person_id: string }; Returns: Json };
      person_share_token: { Args: { p_person_id: string }; Returns: string };
      photo_repair_candidates: {
        Args: {
          p_claim_minutes: number;
          p_limit: number;
          p_max_age_days: number;
        };
        Returns: {
          asin: string;
          attempts: number;
          image_url: string;
          item_id: string;
          owner_id: string;
          product_url: string;
        }[];
      };
      queue_photo: { Args: { p_item_id: string }; Returns: undefined };
      release_for_order: {
        Args: { p_item_id: string; p_user_id: string };
        Returns: boolean;
      };
      save_list_checked: {
        Args: {
          p_expected: string;
          p_items: Json;
          p_list_id: string;
          p_title: string;
        };
        Returns: Json;
      };
      save_repaired_photo: {
        Args: {
          p_item_id: string;
          p_new_image_url: string;
          p_old_image_url: string;
          p_product_url: string;
        };
        Returns: boolean;
      };
      share_preview: { Args: { p_token: string }; Returns: Json };
      shared_item_matching: {
        Args: { p_asin: string; p_person_id: string; p_url: string };
        Returns: string;
      };
      store_host: { Args: { p_url: string }; Returns: string };
      take_amazon_lookup: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      take_photo_deletions: {
        Args: { p_limit: number; p_older_than: string };
        Returns: string[];
      };
      take_repair_amazon_lookup: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      unclaim_gift: {
        Args: { p_item_id: string; p_token: string };
        Returns: boolean;
      };
      unlink_person: { Args: { p_person_id: string }; Returns: boolean };
      url_parts: { Args: { p_url: string }; Returns: string[] };
      viewer_display_name: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      account_addresses: {
        Row: {
          address_checked_at: string | null;
          address_line1: string;
          address_line2: string | null;
          city: string;
          country: string;
          created_at: string;
          phone: string | null;
          recipient_first_name: string;
          recipient_last_name: string;
          share_for_gifts: boolean;
          state: string;
          updated_at: string;
          user_id: string;
          zip: string;
        };
        ComputedFields: never;
        Insert: {
          address_checked_at?: string | null;
          address_line1: string;
          address_line2?: string | null;
          city: string;
          country?: string;
          created_at?: string;
          phone?: string | null;
          recipient_first_name: string;
          recipient_last_name: string;
          share_for_gifts?: boolean;
          state: string;
          updated_at?: string;
          user_id?: string;
          zip: string;
        };
        Update: {
          address_checked_at?: string | null;
          address_line1?: string;
          address_line2?: string | null;
          city?: string;
          country?: string;
          created_at?: string;
          phone?: string | null;
          recipient_first_name?: string;
          recipient_last_name?: string;
          share_for_gifts?: boolean;
          state?: string;
          updated_at?: string;
          user_id?: string;
          zip?: string;
        };
        Relationships: [];
      };
      account_birthdays: {
        Row: {
          created_at: string;
          day: number;
          month: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          day: number;
          month: number;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          day?: number;
          month?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      account_sizes: {
        Row: {
          bra: string | null;
          bra_shared: boolean;
          color: string | null;
          color_shared: boolean;
          created_at: string;
          dress: string | null;
          dress_shared: boolean;
          hat: string | null;
          hat_shared: boolean;
          pants: string | null;
          pants_shared: boolean;
          ring: string | null;
          ring_shared: boolean;
          shoe: string | null;
          shoe_shared: boolean;
          top: string | null;
          top_shared: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          bra?: string | null;
          bra_shared?: boolean;
          color?: string | null;
          color_shared?: boolean;
          created_at?: string;
          dress?: string | null;
          dress_shared?: boolean;
          hat?: string | null;
          hat_shared?: boolean;
          pants?: string | null;
          pants_shared?: boolean;
          ring?: string | null;
          ring_shared?: boolean;
          shoe?: string | null;
          shoe_shared?: boolean;
          top?: string | null;
          top_shared?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          bra?: string | null;
          bra_shared?: boolean;
          color?: string | null;
          color_shared?: boolean;
          created_at?: string;
          dress?: string | null;
          dress_shared?: boolean;
          hat?: string | null;
          hat_shared?: boolean;
          pants?: string | null;
          pants_shared?: boolean;
          ring?: string | null;
          ring_shared?: boolean;
          shoe?: string | null;
          shoe_shared?: boolean;
          top?: string | null;
          top_shared?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      people: {
        Row: {
          address_checked_at: string | null;
          address_line1: string | null;
          address_line2: string | null;
          birth_year: number | null;
          city: string | null;
          country: string;
          created_at: string;
          deleted_at: string | null;
          google_contact_id: string | null;
          id: string;
          linked_user_id: string | null;
          name: string;
          notes: string | null;
          phone: string | null;
          photo_path: string | null;
          recipient_first_name: string | null;
          recipient_last_name: string | null;
          relationship: string;
          state: string | null;
          updated_at: string;
          user_id: string;
          zip: string | null;
        };
        ComputedFields: never;
        Insert: {
          address_checked_at?: string | null;
          address_line1?: string | null;
          address_line2?: string | null;
          birth_year?: number | null;
          city?: string | null;
          country?: string;
          created_at?: string;
          deleted_at?: string | null;
          google_contact_id?: string | null;
          id?: string;
          linked_user_id?: string | null;
          name: string;
          notes?: string | null;
          phone?: string | null;
          photo_path?: string | null;
          recipient_first_name?: string | null;
          recipient_last_name?: string | null;
          relationship: string;
          state?: string | null;
          updated_at?: string;
          user_id?: string;
          zip?: string | null;
        };
        Update: {
          address_checked_at?: string | null;
          address_line1?: string | null;
          address_line2?: string | null;
          birth_year?: number | null;
          city?: string | null;
          country?: string;
          created_at?: string;
          deleted_at?: string | null;
          google_contact_id?: string | null;
          id?: string;
          linked_user_id?: string | null;
          name?: string;
          notes?: string | null;
          phone?: string | null;
          photo_path?: string | null;
          recipient_first_name?: string | null;
          recipient_last_name?: string | null;
          relationship?: string;
          state?: string | null;
          updated_at?: string;
          user_id?: string;
          zip?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          display_name: string | null;
          email: string | null;
          id: string;
          iphone_shortcut_hidden_at: string | null;
          phone: string | null;
          timezone: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id: string;
          iphone_shortcut_hidden_at?: string | null;
          phone?: string | null;
          timezone?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id?: string;
          iphone_shortcut_hidden_at?: string | null;
          phone?: string | null;
          timezone?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      backfill_profile_names: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      backfill_profiles: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      delete_person: { Args: { p_person_id: string }; Returns: undefined };
      is_relationship: { Args: { p_value: string }; Returns: boolean };
      shared_address_for_person: {
        Args: { p_person_id: string };
        Returns: Json;
      };
      shared_city_for_person: { Args: { p_person_id: string }; Returns: Json };
      shown_name: { Args: { p_name: string }; Returns: string };
      sign_up_name: { Args: { p_meta: Json }; Returns: string };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  concierge: {
    Enums: {
      round_status: [
        "scheduled",
        "generating",
        "awaiting_approval",
        "ordered",
        "delivered",
        "complete",
        "needs_address",
        "needs_attention",
        "skipped",
      ],
    },
  },
  lists: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const;
