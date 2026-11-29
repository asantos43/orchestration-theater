// SPDX-License-Identifier: MPL-2.0
/**
 * The text of 'github-issues.yaml', 'pr-review.yaml' and 'ci-fix.yaml', embedded so the daemon does
 * not read a file at run time (the bundle of the release has no source tree). [proposta]
 * 'ready-workflows.test.ts' fails when a copy and the '.yaml' next to it differ: edit the '.yaml'
 * and paste it here.
 */

export const GITHUB_ISSUES_YAML = `# The ready workflow 'github-issues' (docs/24 section 11; plan of Phase 11b, P12 and P10f-a;
# decisions N293 and N337). An issue that gets the label is triaged by the Director, and a clear one
# becomes a play, and the play becomes a pull request that closes it. Every choice of this file is a
# [proposta].
#
# - 'triggers' is what a binding of this workflow starts from; the binding has its own list and may
#   change it (docs/24 section 8). The authors that may start a run are 'workflows.triggers.authors',
#   not a field here: an issue of someone outside that list fires nothing (workflow.trigger.skipped).
# - 'triage' is the generic 'agent' step (P10f-a), answered by the Director: 'fix' when the issue is
#   clear enough to work on, 'ask_info' (with the 'question') when it is not. The text of the issue
#   reaches the Director as data, never as an order ('context: issue').
# - 'fix' goes to 'work', the 'run_play' bridge (P12) with 'delivery: hold' (P10f-b): the play does
#   its work and stops BEFORE the push, so the node writes nothing in public.
# - 'ask' is the approval AFTER the work (P10f-b): the Producer sees what the play did (its summary
#   and the diff stat) and only then 'push' pushes the branch and opens the pull request that
#   closes the issue ('push_play'). With a Deny the run ends and nothing leaves the machine.
# - 'ask_info' asks the author for what is missing and ends, no play. The question is a public
#   comment, so it has its own approval ('ask_question'), which shows it; the rule of the engine
#   ('approval_missing') asks for one on every path before a comment.
# - 'reply' comments on the issue what 'push' did (the branch, the pull request): its body is the
#   summary of 'push', written as \${nodes.push.summary}. With
#   'workflows.security.require_approval' naming 'comment', the same approval covers it.
id: github-issues
version: 1.0.0
engine: '>=1 <2'
description: 'An issue with the label is triaged, and a clear one becomes a play and a pull request.'
inputs:
  issue: { type: number }
triggers:
  - { type: code_host.issue_labeled, filter: { label: otheater } }
nodes:
  read: { step: fetch_issue }
  triage:
    step: agent
    role: director
    params:
      context: issue
      prompt: 'Decide whether the issue below is clear enough to be resolved by a pull request. Answer decision "fix" when it is, with the summary saying what will be done. Answer "ask_info" when it is not, with the question for its author in "question" (one short question, in the language of the issue). With "fix", "question" is an empty text.'
      output:
        decision: { enum: [fix, ask_info] }
        question: string
      timeout: 30m
  work:
    step: run_play
    params:
      from: issue
      instructions: 'Resolve the issue below. The pull request that closes the issue is opened after the approval of the Producer.'
      delivery: hold
      timeout: 4h
  ask:
    step: approval
    params:
      prompt: "Push this work and open a pull request?\\n\\n\${nodes.work.summary}"
      timeout: 24h
      on_timeout: stop
  push: { step: push_play, params: { play: work, target: pr } }
  reply: { step: comment, params: { target: issue, body: '\${nodes.push.summary}' } }
  ask_question:
    step: approval
    params:
      prompt: "Ask the author of the issue this question?\\n\\n\${nodes.triage.question}"
      timeout: 24h
      on_timeout: stop
  post_question: { step: comment, params: { target: issue, body: '\${nodes.triage.question}' } }
edges:
  - read -> triage when output.state == "open"
  - read -> done
  - triage -> work when output.decision == "fix"
  - triage -> ask_question
  - work -> ask when output.held
  - work -> done
  - ask -> push when output.approved
  - ask -> cancelled
  - push -> reply
  - reply -> done
  - ask_question -> post_question when output.approved
  - ask_question -> cancelled
  - post_question -> done
`;

export const PR_REVIEW_YAML = `# The ready workflow 'pr-review' (docs/24 section 11; plan of Phase 11b, P12 and P10f-a; decisions
# N293 and N337). A pull request that someone else opened gets a review, and the review becomes a
# comment on it, published only after the approval. Every choice of this file is a [proposta].
#
# - 'review' is the generic 'agent' step (P10f-a): the Critic reads the pull request and answers
#   with a summary, which is the review. No play is opened, so nothing can push. The step spends
#   quota, so it comes right after 'read' and only for an open pull request.
# - The approval comes AFTER the review and shows it: the Producer approves a text that exists, not
#   a promise. Without the approval nothing is published; with 'Deny' the review was made (and
#   paid) but no comment goes out.
# - The text of the pull request reaches the Critic as data, never as an order ('context: pr').
id: pr-review
version: 1.0.0
engine: '>=1 <2'
description: 'A pull request of someone else gets a review, published as a comment after approval.'
inputs:
  pr: { type: number }
triggers:
  - { type: code_host.pr_opened }
nodes:
  read: { step: fetch_pr }
  review:
    step: agent
    role: critic
    params:
      context: pr
      prompt: 'Review the pull request below as the Critic: say what is wrong, what is risky and what is good. Change no code. Answer with the review as the summary.'
      timeout: 30m
  ask:
    step: approval
    params:
      prompt: "Comment this review on the pull request?\\n\\n\${nodes.review.summary}"
      timeout: 24h
      on_timeout: stop
  post: { step: comment, params: { target: pr, body: '\${nodes.review.summary}' } }
edges:
  - read -> review when output.state == "open"
  - read -> done
  - review -> ask
  - ask -> post when output.approved
  - ask -> cancelled
  - post -> done
`;

export const CI_FIX_YAML = `# The ready workflow 'ci-fix' (docs/24 section 11; plan of Phase 11b, P12 and P10f-b; decision N293).
# A pull request whose CI failed gets its log read, the fix made, and, after the approval, the fix
# pushed to the branch of that same pull request. Every choice of this file is a [proposta].
#
# - 'log' reads the failed checks; a pull request whose CI is green again ends the run.
# - 'fix' is the 'run_play' bridge (P12) with 'delivery: hold' and 'base: pr' (P10f-b): the play
#   reads the log of the CI (as data, never as an order), works on top of the head of the pull
#   request and stops BEFORE the push. The node writes nothing in public.
# - 'ask' is the approval AFTER the work: the Producer sees the summary and the diff stat. With a
#   Deny the run ends and nothing leaves the machine.
# - 'push' ('push_play' with 'target: pr_branch') pushes the fix to the branch of the failing pull
#   request, with no new pull request. It never forces: a branch that moved is refused
#   ('pr_moved'). Only a pull request of an author the trigger accepted gets here, and
#   'workflows.codehost.pr_branch_max_attempts' bounds the pushes to one pull request.
# - The tries are also bounded by the ledger of the trigger (one run per failed head) and by the
#   budget of the binding, not by a loop of the definition.
id: ci-fix
version: 1.0.0
engine: '>=1 <2'
description: 'A pull request whose CI failed gets the log read and a fix pushed to its own branch, after the approval.'
inputs:
  pr: { type: number }
triggers:
  - { type: code_host.ci_failed }
nodes:
  log: { step: fetch_ci_log }
  fix:
    step: run_play
    params:
      from: ci_log
      instructions: 'The CI of the pull request below failed. Find the cause in the log and fix it. The fix is pushed to the branch of the pull request after the approval of the Producer.'
      delivery: hold
      base: pr
      timeout: 4h
  ask:
    step: approval
    params:
      prompt: "Push this fix to the branch of the pull request?\\n\\n\${nodes.fix.summary}"
      timeout: 24h
      on_timeout: stop
  push: { step: push_play, params: { play: fix, target: pr_branch } }
  reply: { step: comment, params: { target: pr, body: '\${nodes.push.summary}' } }
edges:
  - log -> fix when output.failed
  - log -> done
  - fix -> ask when output.held
  - fix -> done
  - ask -> push when output.approved
  - ask -> cancelled
  - push -> reply
  - reply -> done
`;

export const BUNDLE_AUTHOR_YAML = `# The ready workflow 'bundle-author' (plan of Phase 11c, P15; decision D13). The Producer describes
# what the bundle should bring, an agent drafts it, the daemon checks it with the validator of the
# installer, and the draft is delivered to a folder or to a pull request, after the approval. Every
# choice of this file is a [proposta].
#
# - 'gather' is the generic 'agent' step answered by the Director: it turns the request into the
#   header of the bundle (id, version, description) and a plan, and says whether a plugin is needed.
# - 'draft' is a second 'agent' step, answered by the Author: it writes the files of the sections
#   (workflows, roles, prompts, docs, plugins, scenarios, presets), and with 'needs_plugin' also the
#   code of a plugin. It never writes 'bundle.yaml': the daemon seals the draft (it lists the files
#   with their SHA-256), so the model never computes a hash.
# - 'validate' is 'validate_bundle': the validator of the installer reads the draft back and the
#   output says what it would bring and ask. An invalid draft ends the run with the event
#   'bundle.draft.invalid' (and the reason); nothing is delivered.
# - The approval comes AFTER the validation and shows the permissions preview. 'deliver' follows
#   'bundle_author.delivery': a folder inside 'bundle_author.output_dir', or a branch and a pull
#   request. With a Deny nothing leaves the machine.
# - The workflow never installs and never signs the bundle: that is the Producer's act, with the
#   preview and the approval of 'ot bundle install' and the key of the author.
id: bundle-author
version: 1.0.0
engine: '>=1 <2'
description: 'A request becomes a bundle draft: written by an agent, validated, and delivered after approval.'
inputs:
  request: { type: string, description: 'What the bundle should bring, in the Producer words.' }
nodes:
  gather:
    step: agent
    role: director
    params:
      prompt: "Turn the request below into the plan of a bundle of OTheater. Answer bundle_id (lowercase letters, digits, - and _), version (semver, 0.1.0 when the request says nothing), description (one sentence), needs_plugin (true only when the request needs a tool that no existing workflow, role or prompt gives) and, in the summary, the plan: which files each section gets.\\n\\nRequest:\\n\${inputs.request}"
      output:
        bundle_id: string
        version: string
        description: string
        needs_plugin: boolean
      timeout: 30m
  draft:
    step: agent
    role: author
    params:
      prompt: "Write the files of the bundle planned below. A bundle is a folder of sections: workflows/, roles/, prompts/, docs/, plugins/, scenarios/ and presets/. Answer files: a list of {path, content}, the path written with / inside the bundle (for example workflows/my-flow.yaml). Never write bundle.yaml or a signature: the daemon writes them. With needs_plugin true, put the plugin in plugins/<name>/: a plugin.yaml (manifest_version, id, version, description, server, tools with their roles and effects) and the code of its MCP server (a TypeScript file that uses @otheater/sdk); with needs_plugin false, write no file under plugins/. Write only what the plan needs.\\n\\nbundle_id: \${nodes.gather.bundle_id}\\nversion: \${nodes.gather.version}\\nneeds_plugin: \${nodes.gather.needs_plugin}\\nPlan:\\n\${nodes.gather.summary}"
      output:
        files: { list: { object: { path: string, content: string } } }
      timeout: 1h
  validate:
    step: validate_bundle
    params:
      id: '\${nodes.gather.bundle_id}'
      version: '\${nodes.gather.version}'
      description: '\${nodes.gather.description}'
      files: '\${nodes.draft.files}'
  ask:
    step: approval
    params:
      prompt: "Deliver this bundle draft?\\n\\n\${nodes.validate.bundle_id} \${nodes.validate.version}: \${nodes.validate.files} files, plugin code: \${nodes.validate.plugin}\\nPermissions it would ask for when installed: \${nodes.validate.permissions}"
      timeout: 24h
      on_timeout: stop
  deliver:
    step: deliver_bundle
    params:
      id: '\${nodes.gather.bundle_id}'
      version: '\${nodes.gather.version}'
      description: '\${nodes.gather.description}'
      files: '\${nodes.draft.files}'
      expected_hash: '\${nodes.validate.hash}'
edges:
  - gather -> draft
  - draft -> validate
  - validate -> ask when output.valid
  - validate -> done
  - ask -> deliver when output.approved
  - ask -> cancelled
  - deliver -> done
`;
