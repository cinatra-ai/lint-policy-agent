// The definition this agent ships: which flow it is, which steps it has, what its one
// call asks for, what its start step asks for, what the run ends on and how the steps
// are connected. A change of the flow changes this file in the same pull request.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const oas = JSON.parse(readFileSync(join(root, "cinatra/oas.json"), "utf8"));
const refs = oas.$referenced_components;
const cinatra = oas.metadata.cinatra;
const titlesAndTypes = (list) => Object.fromEntries(list.map((entry) => [entry.title, entry.type]));

// The connections as sorted text, so that their place in the file does not count.
const dataWires = oas.data_flow_connections
  .map((c) => `${c.source_node.$component_ref}.${c.source_output} > ${c.destination_node.$component_ref}.${c.destination_input}`)
  .sort();
const controlWires = oas.control_flow_connections
  .map((c) => c.from_node.$component_ref + (c.from_branch ? "." + c.from_branch : "") + " > " + c.to_node.$component_ref)
  .sort();

test("the definition is an Agent Spec 26.1.0 flow of type node that names this package", () => {
  assert.equal(oas.agentspec_version, "26.1.0");
  assert.equal(oas.component_type, "Flow");
  assert.equal(cinatra.type, "node");
  assert.equal(pkg.name, "@cinatra-ai/lint-policy-agent");
  assert.equal(cinatra.packageName, pkg.name);
});

// There is one call and it goes to the scanners, so no step asks a model.
// A flow inside this flow would be a step of its own here.
test("the flow has exactly these steps", () => {
  const types = Object.fromEntries(Object.entries(refs).map(([id, step]) => [id, step.component_type]));
  assert.deepEqual(types, {
    start: "StartNode",
    scan_all: "ApiNode",
    emit_output: "OutputMessageNode",
    end: "EndNode",
  });
});

test("the one call is this request to the application's scanners", () => {
  assert.equal(refs.scan_all.url, "{{CINATRA_BASE_URL}}/api/oas-lint/scan-all");
  assert.equal(refs.scan_all.http_method, "POST");
  assert.deepEqual(refs.scan_all.data, {
    oasJson: "{{ oasJson }}",
    packageJson: "{{ packageJson }}",
    packageSlug: "{{ packageSlug }}",
    policyVersion: "{{ policyVersion }}",
    agent_id: "lint-policy-agent",
    agent_run_id: "{{ agent_run_id }}",
  });
});

test("the start step asks for the flow to check and declares the others as plumbing", () => {
  assert.equal(oas.start_node.$component_ref, "start");
  const { required, hidden } = refs.start.metadata.cinatra;
  assert.deepEqual(required, ["oasJson"]);
  assert.deepEqual([...hidden].sort(), ["agent_run_id", "packageJson", "packageSlug", "policyVersion"]);
  assert.deepEqual([...required, ...hidden].sort(), refs.start.inputs.map((i) => i.title).sort());
  assert.deepEqual(oas.inputs.map((i) => i.title).sort(), refs.start.inputs.map((i) => i.title).sort());
});

// Another agent that calls this one reads the findings from this message.
test("the findings go out as this message", () => {
  assert.deepEqual(titlesAndTypes(refs.emit_output.inputs), { findings: "string" });
  assert.equal(refs.emit_output.message, '{"findings":{{ findings }}}');
});

test("the run ends on the findings alone", () => {
  assert.deepEqual(refs.end.outputs, [{ title: "findings", type: "string" }]);
  assert.deepEqual(titlesAndTypes(oas.outputs), { findings: "string" });
});

test("the steps run in this order and hand on these values", () => {
  assert.deepEqual(controlWires, [
    "emit_output > end",
    "scan_all > emit_output",
    "start > scan_all",
  ]);
  assert.deepEqual(dataWires, [
    "scan_all.findings > emit_output.findings",
    "scan_all.findings > end.findings",
    "start.agent_run_id > scan_all.agent_run_id",
    "start.oasJson > scan_all.oasJson",
    "start.packageJson > scan_all.packageJson",
    "start.packageSlug > scan_all.packageSlug",
    "start.policyVersion > scan_all.policyVersion",
  ]);
});
