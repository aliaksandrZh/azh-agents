# The azh-worker delta: the runtime base is supplied by the provisioner; the agent
# places its profile where pi expects it and adds whatever else its image needs.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

COPY profile/ /root/.pi/agent/
