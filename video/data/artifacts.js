window.ARTIFACTS = {
  "captured_at": "2026-12-05T12:25:08.280Z",
  "server": "runtime/mcp-server.mjs on 127.0.0.1:8789",
  "agent": "doorway-replay-script",
  "tools": [
    {
      "name": "get_business_info",
      "description": "Name, address, opening hours and booking rules for Café Lahore Brew.",
      "inputs": []
    },
    {
      "name": "get_menu",
      "description": "Menu items and prices (PKR) at Café Lahore Brew.",
      "inputs": []
    },
    {
      "name": "check_availability",
      "description": "Check whether Café Lahore Brew has a table for a party at a date and time.",
      "inputs": [
        "date",
        "time",
        "party_size"
      ]
    },
    {
      "name": "book_table",
      "description": "Book a table at Café Lahore Brew. Check availability first.",
      "inputs": [
        "date",
        "time",
        "party_size",
        "name",
        "phone"
      ]
    }
  ],
  "tools_list_request": {
    "jsonrpc": "2.0",
    "id": 4,
    "method": "tools/list",
    "params": {}
  },
  "business_info": {
    "request": {
      "jsonrpc": "2.0",
      "id": 5,
      "method": "tools/call",
      "params": {
        "name": "get_business_info",
        "arguments": {}
      }
    },
    "response": {
      "result": {
        "content": [
          {
            "type": "text",
            "text": "{\"name\":\"Café Lahore Brew\",\"description\":\"Specialty coffee and desi breakfast café in Gulberg III, Lahore.\",\"address\":\"Main Boulevard, Gulberg III, Lahore\",\"timezone\":\"Asia/Karachi\",\"hours\":{\"open\":\"12:00\",\"close\":\"23:00\",\"last_booking\":\"22:00\"},\"booking_rules\":{\"slot_minutes\":30,\"max_guests_per_slot\":20,\"max_party_size\":12},\"today\":\"2026-12-05\"}"
          }
        ]
      },
      "jsonrpc": "2.0",
      "id": 5
    }
  },
  "availability": {
    "request": {
      "jsonrpc": "2.0",
      "id": 6,
      "method": "tools/call",
      "params": {
        "name": "check_availability",
        "arguments": {
          "date": "2026-12-05",
          "time": "20:00",
          "party_size": 4
        }
      }
    },
    "response": {
      "result": {
        "content": [
          {
            "type": "text",
            "text": "{\"available\":true,\"reason\":null,\"seats_left\":20}"
          }
        ]
      },
      "jsonrpc": "2.0",
      "id": 6
    }
  },
  "booking": {
    "request": {
      "jsonrpc": "2.0",
      "id": 7,
      "method": "tools/call",
      "params": {
        "name": "book_table",
        "arguments": {
          "date": "2026-12-05",
          "time": "20:00",
          "party_size": 4,
          "name": "Ali"
        }
      }
    },
    "response": {
      "result": {
        "content": [
          {
            "type": "text",
            "text": "{\"booked\":true,\"confirmation\":\"DW-0001\",\"date\":\"2026-12-05\",\"time\":\"20:00\",\"party_size\":4,\"name\":\"Ali\"}"
          }
        ]
      },
      "jsonrpc": "2.0",
      "id": 7
    }
  },
  "saved_booking": {
    "id": "DW-0001",
    "business": "cafe-lahore-brew",
    "date": "2026-12-05",
    "time": "20:00",
    "party_size": 4,
    "name": "Ali",
    "phone": null,
    "status": "confirmed",
    "source": "ai-agent",
    "agent": "doorway-replay-script",
    "created_at": "2026-12-05T12:25:08.278Z"
  },
  "call_log": [
    {
      "at": "2026-12-05T12:25:08.268Z",
      "business": "cafe-lahore-brew",
      "tool": "get_business_info",
      "args": {},
      "ok": true,
      "agent": "doorway-replay-script"
    },
    {
      "at": "2026-12-05T12:25:08.273Z",
      "business": "cafe-lahore-brew",
      "tool": "check_availability",
      "args": {
        "date": "2026-12-05",
        "time": "20:00",
        "party_size": 4
      },
      "ok": true,
      "agent": "doorway-replay-script"
    },
    {
      "at": "2026-12-05T12:25:08.278Z",
      "business": "cafe-lahore-brew",
      "tool": "book_table",
      "args": {
        "date": "2026-12-05",
        "time": "20:00",
        "party_size": 4
      },
      "ok": true,
      "agent": "doorway-replay-script"
    }
  ]
};
