# The azh-worker delta: the runtime base is supplied at build time (AGENT_BASE_IMAGE);
# the agent places its profile where pi expects it and adds whatever else its image needs.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

COPY profile/ /opt/.pi/agent/
