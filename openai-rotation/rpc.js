export const id = "local-openai-rotation"
export const rpc = {
  id,
  methods: {
    autoResume: {
      input: {
        type: "object",
        properties: { enabled: { type: "boolean" } },
        required: ["enabled"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { autoResume: { type: "boolean" }, waiting: { type: "integer" } },
        required: ["autoResume", "waiting"],
        additionalProperties: false,
      },
    },
    manage: {
      input: {
        type: "object",
        properties: {
          ref: { type: "string" },
          action: { type: "string", enum: ["open", "reset", "refresh"] },
        },
        required: ["action"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    display: {
      input: { type: "object", properties: { phase: { type: "string" } }, additionalProperties: false },
      output: { type: "object", properties: { phase: { type: "string" } }, required: ["phase"] },
    },
    limits: {
      input: { type: "object", properties: { verify: { type: "boolean" } }, additionalProperties: false },
      output: {
        type: "object",
        properties: {
          rows: { type: "array", items: { type: "object" } },
          primary: { type: ["number", "null"] },
          secondary: { type: ["number", "null"] },
          autoResume: { type: "boolean" },
          waiting: { type: "integer" },
        },
        required: ["rows", "primary", "secondary"],
        additionalProperties: false,
      },
    },
    status: {
      input: { type: "object", properties: { notify: { type: "boolean" } }, additionalProperties: false },
      output: {
        type: "object",
        properties: { accounts: { type: "integer" }, active: { type: "boolean" } },
        required: ["accounts", "active"],
        additionalProperties: false,
      },
    },
  },
  events: {
    changed: { schema: { type: "object", additionalProperties: false } },
    notice: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["message", "stop"],
        properties: { message: { type: "string" }, stop: { type: "boolean" } },
      },
    },
  },
}
