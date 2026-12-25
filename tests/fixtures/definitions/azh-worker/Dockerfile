# The azh-worker delta: the runtime base is supplied by the provisioner — the agent
# owns only its own data.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

COPY profile/ /opt/pi-agent/profile/

LABEL agent.name="azh-worker"
