; TypeScript-only patterns. Concatenated onto symbols.base.scm for the
; typescript and tsx grammars only — these node types do not exist in the
; JavaScript grammar, so they must never reach a Query built for it.
(interface_declaration name: (type_identifier) @name) @symbol
(method_signature name: (property_identifier) @name) @symbol
(abstract_method_signature name: (property_identifier) @name) @symbol