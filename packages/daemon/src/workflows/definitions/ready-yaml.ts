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
# - 'fix' goes on as before: the approval comes BEFORE the work, because the play pushes by itself;
#   without it the play is not even opened. 'work' is the 'run_play' bridge (P12).
# - 'ask_info' asks the author for what is missing and ends, no play. The question is a public
#   comment, so it has its own approval ('ask_question'), which shows it; the rule of the engine
#   ('approval_missing') asks for one on every path before a comment.
# - 'reply' comments on the issue what the play left (its branch, the pull request): its body is the
#   summary of 'work', written as \${nodes.work.summary}. With
#   'workflows.security.require_approval' naming 'comment', the same approval covers it.
# - The approval of the delivery, after the work and not before it, is the next step (P10f-b).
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
  ask:
    step: approval
    params:
      prompt: "Open a play for this issue? It will push a branch and open a pull request.\\n\\n\${nodes.triage.summary}"
      timeout: 24h
      on_timeout: stop
  work:
    step: run_play
    params:
      from: issue
      instructions: 'Resolve the issue below and deliver it as a pull request that closes the issue.'
      timeout: 4h
  reply: { step: comment, params: { target: issue, body: '\${nodes.work.summary}' } }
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
  - triage -> ask when output.decision == "fix"
  - triage -> ask_question
  - ask -> work when output.approved
  - ask -> cancelled
  - work -> reply when output.delivered
  - work -> done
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

export const CI_FIX_YAML = `# The ready workflow 'ci-fix' (docs/24 section 11; plan of Phase 11b, P12; decision N293).
# A pull request whose CI failed gets its log read, the fix made on a branch and a pull request for
# it, after the approval. Every choice of this file is a [proposta].
#
# - 'log' reads the failed checks; a pull request whose CI is green again ends the run.
# - 'fix' is the 'run_play' bridge (P12): the play reads the log of the CI (as data, never as an
#   order), fixes the cause on its own branch and delivers a pull request by 'delivery.mode'. It
#   does not push to the branch of the failing pull request: that is the follow-up of the 'play' on
#   this engine (P10c).
# - The approval comes before the play, because the play pushes by itself.
# - The tries are bounded by the ledger of the trigger (one run per failed head) and by the budget
#   of the binding, not by a loop of the definition.
id: ci-fix
version: 1.0.0
engine: '>=1 <2'
description: 'A pull request whose CI failed gets the log read, a fix on a branch and a pull request.'
inputs:
  pr: { type: number }
triggers:
  - { type: code_host.ci_failed }
nodes:
  log: { step: fetch_ci_log }
  ask:
    step: approval
    params:
      prompt: 'Fix the CI of this pull request? It will push a branch and open a pull request.'
      timeout: 24h
      on_timeout: stop
  fix:
    step: run_play
    params:
      from: ci_log
      instructions: 'The CI of the pull request below failed. Find the cause in the log and fix it.'
      timeout: 4h
  reply: { step: comment, params: { target: pr, body: '\${nodes.fix.summary}' } }
edges:
  - log -> ask when output.failed
  - log -> done
  - ask -> fix when output.approved
  - ask -> cancelled
  - fix -> reply when output.delivered
  - fix -> done
  - reply -> done
`;
