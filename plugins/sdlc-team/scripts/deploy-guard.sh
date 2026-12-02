#!/usr/bin/env bash
# sdlc-team deploy guard — PreToolUse hook for the Bash tool.
#
# Forces a human confirmation prompt ("ask") before Claude or any subagent runs a
# command that changes infrastructure, deployments, cloud resources or protected
# git branches. It never blocks outright and never auto-approves: it only makes
# sure a person sees the exact command first.
#
# Disable for a session:   export SDLC_GUARD_DISABLE=1
# Add your own patterns:   export SDLC_GUARD_EXTRA='mytool +release|other-cli +push'
# Let the team push main:   export SDLC_GUARD_ALLOW_MAIN_PUSH=1   (force pushes still ask)
# Release-train envs:      export SDLC_GUARD_AUTO_ENVS='dev|qa'  (deploys naming only these envs run without a prompt)
#                          (POSIX extended regex, matched case-insensitively)

[ "${SDLC_GUARD_DISABLE:-0}" = "1" ] && exit 0

input="$(cat)"

# Extract tool_input.command; fall back to the raw JSON if no parser is available.
cmd=""
if command -v jq >/dev/null 2>&1; then
  cmd="$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null)"
elif command -v python3 >/dev/null 2>&1; then
  cmd="$(printf '%s' "$input" | python3 -c 'import json,sys
try:
    print(json.load(sys.stdin).get("tool_input",{}).get("command",""))
except Exception:
    pass' 2>/dev/null)"
fi
[ -z "$cmd" ] && cmd="$input"

# Collapse newlines so multi-line commands match as one string.
cmd="$(printf '%s' "$cmd" | tr '\n\r' '  ')"

match() { printf '%s' "$cmd" | grep -Eiq -- "$1"; }

reason=""
add() { reason="${reason:+$reason; }$1"; }

S='[[:space:]]+'          # one or more spaces
B="(^|[;&|(\`\"'[:space:]])"  # command boundary (start, separator, quote, space)

# --- Infrastructure as code -------------------------------------------------
match "${B}(terraform|tofu|terragrunt)${S}([^;&|]*${S})?(apply|destroy|import|taint|untaint|force-unlock|run-all${S}(apply|destroy))" \
  && add "Terraform/OpenTofu change to real infrastructure or state"
match "${B}(terraform|tofu)${S}state${S}(rm|mv|push|replace-provider)" \
  && add "Terraform state surgery"
match "${B}(cdk|cdktf)${S}([^;&|]*${S})?(deploy|destroy)" && add "CDK deploy/destroy"
match "${B}sam${S}(deploy|delete)" && add "AWS SAM deploy/delete"
match "${B}(serverless|sls)${S}(deploy|remove)" && add "Serverless Framework deploy/remove"
match "${B}pulumi${S}(up|destroy|refresh)" && add "Pulumi change"

# --- Kubernetes / Helm ----------------------------------------------------------
match "${B}(kubectl|oc)${S}([^;&|]*${S})?(apply|create|delete|replace|patch|edit|scale|drain|cordon|uncordon|taint|rollout${S}(restart|undo)|set${S}image)" \
  && add "Kubernetes cluster change"
if match "${B}helm${S}([^;&|]*${S})?(install|upgrade|uninstall|delete|rollback)" && ! match "${B}helm${S}diff${S}"; then
  add "Helm release change"
fi
match "${B}(argocd${S}app${S}(sync|delete|rollback)|flux${S}(reconcile|suspend|resume))" && add "GitOps sync/rollback"

# --- AWS CLI mutating calls -------------------------------------------------------
match "${B}aws${S}([^;&|]*${S})?(delete-[a-z-]+|terminate-instances|stop-instances|reboot-instances|deregister-[a-z-]+|update-service|update-function-code|update-function-configuration|create-deployment|start-pipeline-execution|put-bucket-policy|put-bucket-acl|put-[a-z-]*policy|attach-[a-z-]*policy|detach-[a-z-]*policy|create-access-key|modify-db-[a-z-]+|restore-db-[a-z-]+|update-stack|create-stack|execute-change-set|send-command|start-automation-execution|put-parameter|create-secret|put-secret-value|update-secret|authorize-security-group-[a-z]+|revoke-security-group-[a-z]+)" \
  && add "AWS CLI call that changes cloud resources"
match "${B}aws${S}([^;&|]*${S})?cloudformation${S}deploy" && add "CloudFormation deploy"
match "${B}aws${S}([^;&|]*${S})?s3${S}(rm|rb|mv)" && add "S3 delete/move"
match "${B}aws${S}([^;&|]*${S})?s3${S}sync${S}[^;&|]*--delete" && add "S3 sync with --delete"
match "${B}aws${S}ecr${S}[^;&|]*batch-delete-image" && add "ECR image delete"

# --- Config management / other deploy tools --------------------------------------
if match "${B}ansible-playbook${S}" && ! match "--check"; then
  add "Ansible playbook run without --check"
fi
match "${B}ansible${S}[^;&|]*${S}-m${S}(shell|command|raw|service|systemd|reboot)" && add "Ansible ad-hoc command"
match "${B}(eb${S}deploy|eb${S}terminate|copilot${S}[a-z]+${S}deploy|gcloud${S}[^;&|]*deploy|az${S}[^;&|]*(deploy|delete))" && add "Platform deploy/delete"
match "${B}docker${S}push" && add "Pushing a container image to a registry"
match "${B}(npm|pnpm|yarn)${S}publish|${B}twine${S}upload|${B}mvn${S}[^;&|]*deploy|${B}gradle[w]?${S}[^;&|]*publish" \
  && add "Publishing a package"

# --- Git -------------------------------------------------------------------------------
# Rebased feature branches may be updated with --force-with-lease (never main/develop/release).
lease_feature=0
if match "${B}git${S}push${S}[^;&|]*--force-with-lease" && match "${B}git${S}push${S}[^;&|]*feature/" \
   && ! match "${B}git${S}push${S}[^;&|]*(--force([[:space:]\"']|$)|-f([[:space:]\"']|$)|--mirror|--delete|:refs/)" \
   && ! match "${B}git${S}push${S}[^;&|]*[[:space:]:+](main|master|develop|integration|release/[^[:space:]]*|prod[a-z0-9-]*)([[:space:];&|\"']|$)"; then
  lease_feature=1
fi
[ "$lease_feature" = 1 ] || match "${B}git${S}push${S}[^;&|]*(--force|--force-with-lease|-f([[:space:]\"']|$)|--mirror|--delete|:refs/)" \
  && [ "$lease_feature" = 0 ] && add "Force/destructive git push"
if [ "${SDLC_GUARD_ALLOW_MAIN_PUSH:-0}" != "1" ]; then
  match "${B}git${S}push${S}([^;&|]*${S})?([^[:space:];&|]*:)?\+?(main|master|develop|integration|release/[^[:space:];&|]*|prod[a-z0-9-]*)([[:space:];&|\"']|$)" \
    && add "Push to a protected branch"
fi
match "${B}git${S}(reset${S}--hard|clean${S}-[a-z]*f[a-z]*d|clean${S}-[a-z]*d[a-z]*f)" && add "Destructive local git operation"

# --- Databases ------------------------------------------------------------------------
match "(drop${S}(table|database|schema)|truncate${S}table)" && add "Destructive SQL"
match "${B}(flyway${S}(migrate|clean|repair)|liquibase${S}(update|rollback|drop-all)|alembic${S}(upgrade|downgrade)|rails${S}db:(migrate|rollback|drop)|prisma${S}migrate${S}deploy)" \
  && add "Database migration"

match "${B}gh${S}(workflow${S}run|run${S}rerun)${S}[^;&|]*(deploy|release|prod|rollout|promote)" && add "Triggers a deployment workflow"

# --- User-defined extras ---------------------------------------------------------------
if [ -n "${SDLC_GUARD_EXTRA:-}" ] && match "${SDLC_GUARD_EXTRA}"; then
  add "Matches SDLC_GUARD_EXTRA"
fi

[ -z "$reason" ] && exit 0

# --- Release train to environments the user approved for unattended deploys ---------------
# export SDLC_GUARD_AUTO_ENVS='dev|qa'   lets the team deploy to those environments without a prompt.
# Only when the command names one of those environments, names no production-like target, and
# does not destroy or delete anything. Everything else still asks.
if [ -n "${SDLC_GUARD_AUTO_ENVS:-}" ] \
   && printf '%s' "$cmd" | grep -Eiq -- "(^|[^a-z0-9])(${SDLC_GUARD_AUTO_ENVS})([^a-z0-9]|$)" \
   && ! match "(^|[^a-z0-9])(prod|production|prd|live|main|master|release)([^a-z0-9]|$)" \
   && ! match "(destroy|delete|terminate|deregister|drop|truncate|[[:space:]]rm[[:space:]]|--force|--mirror|state${S}rm|run-all|-auto-approve.*destroy|purge|uninstall)"; then
  exit 0
fi

# JSON-escape the reason (it only contains our own fixed strings, but be safe).
esc="$(printf '%s' "$reason" | sed 's/\\/\\\\/g; s/"/\\"/g')"
printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"sdlc-team deploy guard: %s. Confirm only if this environment/change was approved."}}\n' "$esc"
exit 0
