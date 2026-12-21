import { describe, expect, it } from "vitest";
import { matchRepoPath, parseStackTrace } from "./trace.js";

describe("parseStackTrace (M-108 C6)", () => {
  it("V8 (JS/TS)", () => {
    const frames = parseStackTrace(
      [
        "TypeError: Cannot read properties of undefined (reading 'id')",
        "    at fetchUser (/home/runner/work/app/app/src/users/fetchUser.ts:12:5)",
        "    at async handler (file:///home/runner/work/app/app/src/api.ts:30:3)",
        "    at node:internal/process/task_queues:95:5",
      ].join("\n"),
    );
    expect(frames).toEqual([
      {
        language: "javascript",
        file: "/home/runner/work/app/app/src/users/fetchUser.ts",
        line: 12,
        column: 5,
        function: "fetchUser",
      },
      {
        language: "javascript",
        file: "/home/runner/work/app/app/src/api.ts",
        line: 30,
        column: 3,
        function: "handler",
      },
      {
        language: "javascript",
        file: "node:internal/process/task_queues",
        line: 95,
        column: 5,
      },
    ]);
  });

  it("Python", () => {
    const frames = parseStackTrace(
      [
        "Traceback (most recent call last):",
        '  File "/srv/app/api/views.py", line 41, in get',
        "    return load(pk)",
        '  File "/usr/lib/python3.12/json/__init__.py", line 7, in loads',
        "ValueError: bad",
      ].join("\n"),
    );
    expect(frames.map((f) => [f.language, f.file, f.line, f.function])).toEqual(
      [
        ["python", "/srv/app/api/views.py", 41, "get"],
        ["python", "/usr/lib/python3.12/json/__init__.py", 7, "loads"],
      ],
    );
  });

  it("Go", () => {
    const frames = parseStackTrace(
      [
        "panic: runtime error: index out of range",
        "",
        "goroutine 1 [running]:",
        "example.com/svc/pkg/store.(*Store).Get(...)",
        "\t/build/svc/pkg/store/store.go:88 +0x1d",
        "main.main()",
        "\t/build/svc/main.go:12 +0x25",
      ].join("\n"),
    );
    expect(frames.map((f) => [f.file, f.line, f.function])).toEqual([
      [
        "/build/svc/pkg/store/store.go",
        88,
        "example.com/svc/pkg/store.(*Store).Get",
      ],
      ["/build/svc/main.go", 12, "main.main"],
    ]);
  });

  it("Java and Kotlin take the folder from the package", () => {
    const frames = parseStackTrace(
      [
        'Exception in thread "main" java.lang.NullPointerException',
        "\tat com.acme.billing.Invoice.total(Invoice.java:57)",
        "\tat com.acme.App.main(App.kt:9)",
      ].join("\n"),
    );
    expect(frames.map((f) => [f.language, f.file, f.line])).toEqual([
      ["java", "com/acme/billing/Invoice.java", 57],
      ["java", "com/acme/App.kt", 9],
    ]);
  });

  it("C#", () => {
    const [frame] = parseStackTrace(
      "   at Acme.Billing.Invoice.Total(Int32 n) in /src/Billing/Invoice.cs:line 42",
    );
    expect(frame).toEqual({
      language: "csharp",
      file: "/src/Billing/Invoice.cs",
      line: 42,
      function: "Acme.Billing.Invoice.Total",
    });
  });

  it("Ruby", () => {
    const frames = parseStackTrace(
      [
        "app/models/user.rb:14:in `full_name': undefined method (NoMethodError)",
        "\tfrom app/controllers/users_controller.rb:5:in 'UsersController#show'",
      ].join("\n"),
    );
    expect(frames.map((f) => [f.language, f.file, f.line, f.function])).toEqual(
      [
        ["ruby", "app/models/user.rb", 14, "full_name"],
        [
          "ruby",
          "app/controllers/users_controller.rb",
          5,
          "UsersController#show",
        ],
      ],
    );
  });

  it("PHP", () => {
    const frames = parseStackTrace(
      [
        "PHP Fatal error:  Uncaught Exception: boom in /var/www/src/Cart.php:31",
        "#0 /var/www/src/Checkout.php(12): Cart->total()",
      ].join("\n"),
    );
    expect(frames.map((f) => [f.language, f.file, f.line])).toEqual([
      ["php", "/var/www/src/Cart.php", 31],
      ["php", "/var/www/src/Checkout.php", 12],
    ]);
  });

  it("Rust", () => {
    const frames = parseStackTrace(
      [
        "thread 'main' panicked at src/parser.rs:120:9:",
        "index out of bounds",
        "   3: mycrate::parser::parse",
        "             at ./src/parser.rs:120:9",
        "   4: mycrate::main",
        "             at ./src/main.rs:4:5",
      ].join("\n"),
    );
    expect(frames.map((f) => [f.language, f.file, f.line, f.function])).toEqual(
      [
        ["rust", "src/parser.rs", 120, "mycrate::parser::parse"],
        ["rust", "./src/main.rs", 4, "mycrate::main"],
      ],
    );
  });

  it("reads frames out of a timestamped CI log and ignores the rest", () => {
    const frames = parseStackTrace(
      [
        "2026-12-20T10:00:00.123Z ##[group]Run tests",
        "2026-12-20T10:00:01.456Z     at run (/home/runner/work/a/a/src/x.ts:3:1)",
        "2026-12-20T10:00:02.000Z done",
      ].join("\n"),
    );
    expect(frames).toHaveLength(1);
    expect(frames[0]?.line).toBe(3);
  });
});

describe("matchRepoPath", () => {
  const files = [
    "src/users/fetchUser.ts",
    "src/main/java/com/acme/billing/Invoice.java",
    "api/views.py",
  ];
  it("matches CI absolute paths, root-relative paths and Java package paths", () => {
    expect(
      matchRepoPath(
        "/home/runner/work/app/app/src/users/fetchUser.ts",
        "/repo",
        files,
      ),
    ).toBe("src/users/fetchUser.ts");
    expect(matchRepoPath("/repo/api/views.py", "/repo", files)).toBe(
      "api/views.py",
    );
    expect(matchRepoPath("com/acme/billing/Invoice.java", "/repo", files)).toBe(
      "src/main/java/com/acme/billing/Invoice.java",
    );
  });
  it("frames from libraries and the runtime are outside the repo", () => {
    expect(
      matchRepoPath("node:internal/process/task_queues", "/repo", files),
    ).toBeUndefined();
    expect(
      matchRepoPath("/usr/lib/python3.12/json/__init__.py", "/repo", files),
    ).toBeUndefined();
  });
});
