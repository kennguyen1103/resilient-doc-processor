# T01 Diagrams

- **Depends on:** none
- **ADRs:** none
- **Status:** Not started

Draw the diagrams in Mermaid before writing any code. GitHub renders Mermaid natively, so Mermaid is the only format: no draw.io and no exported images. Put each diagram in a ` ```mermaid ` block in a Markdown file under `docs/architecture/`, with a short paragraph explaining what it shows:

- [ ] C4 context
- [ ] C4 container
- [ ] Worker components
- [ ] Job lifecycle (state diagram)
- [ ] Sequence: happy path
- [ ] Sequence: Gemini 429 retry
- [ ] Sequence: vendor 5xx retry

## C4 diagrams: use a flowchart with C4 styling

Mermaid's own `C4Context` / `C4Container` syntax is experimental and gives poor, hard-to-control layouts. Draw the C4 context, C4 container and worker component diagrams as a `flowchart` styled with the usual C4 colours instead:

- One `classDef` for each element kind, using these colours: person `#08427b`, software system `#1168bd`, container `#438dd5`, component `#85bbf0` (dark text), external system `#999999`. Use white text except where noted.
- Each node label follows the C4 layout: name in bold, then `[type: technology]`, then a one-line description, e.g. `api["<b>API</b><br/>[Container: NestJS]<br/>Accepts uploads, returns job status"]`.
- Draw system and container boundaries with `subgraph`, using a dashed border (`style <id> fill:none,stroke-dasharray:5 5`).
- Label each edge with what it does and, where useful, the protocol, e.g. `-->|"Enqueues jobs [BullMQ]"|`.

Use `stateDiagram-v2` for the job lifecycle and `sequenceDiagram` for the sequences.

Before ticking an item, check it renders in GitHub's Markdown preview (or the Mermaid Live Editor).

If the implementation changes the design, update the diagram in the same commit.
