; Edge extraction patterns, valid for both the JavaScript and TypeScript
; grammars. Every node type here must exist in BOTH grammars or Query
; compilation throws, so class/interface heritage is NOT captured here — its
; node structure differs between the grammars (TS has extends_clause /
; implements_clause; JS has the base expression directly under class_heritage)
; and is extracted by walking in the parser instead.
;
; `@call` captures the call_expression node; `@name` is the called identifier.
; `@object` captures the receiver in member calls (obj.foo()), using `(_)` so
; `this`/`super` qualify too.
; Imports are walked in typescript.ts to retain aliases and binding kinds.

; plain call: foo(x)
(call_expression function: (identifier) @name) @call
; member call: obj.foo(x) — obj is `this`, `super`, an import binding, or a local
(call_expression
  function: (member_expression
    object: (_) @object
    property: (property_identifier) @name)) @call
