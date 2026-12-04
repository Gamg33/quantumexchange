FROM python:3.12-slim
WORKDIR /app
COPY app.py quality.py ./
COPY static static
RUN mkdir /app/data && chown -R 10001:10001 /app
USER 10001
ENV QEX_DB=/app/data/market.db
EXPOSE 8080
CMD ["python","app.py"]
