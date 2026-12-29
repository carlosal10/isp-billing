FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends freeradius freeradius-utils python3 ca-certificates && rm -rf /var/lib/apt/lists/*
COPY spool.py auth_pilot.py /app/
RUN chmod 0555 /app/spool.py
ENTRYPOINT ["/usr/bin/python3","/app/spool.py"]
