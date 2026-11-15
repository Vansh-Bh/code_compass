; Shared symbol extraction patterns, valid for both the JavaScript and
; TypeScript grammars. Every node type here must exist in BOTH grammars or
; Query compilation throws for the grammar that lacks it (e.g. the JavaScript
; grammar has no `type_identifier`, so class names use the `(_)` wildcard).
;
; `@symbol` marks the whole declaration node (its row span becomes
; line_start/line_end); `@name` marks the symbol's name.
(function_declaration name: (identifier) @name) @symbol
(generator_function_declaration name: (identifier) @name) @symbol
(class_declaration name: (_) @name) @symbol
(method_definition name: (property_identifier) @name) @symbol
; Variable-bound arrows and function expressions are symbols of the declarator.
(variable_declarator name: (identifier) @name value: (arrow_function)) @symbol
(variable_declarator name: (identifier) @name value: (function_expression)) @symbol
(variable_declarator name: (identifier) @name value: (generator_function)) @symbol
(import_statement source: (string) @name) @symbol
