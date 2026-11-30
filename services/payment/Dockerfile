# Build từ thư mục gốc repo: docker build -f services/payment/Dockerfile .
FROM maven:3.9.16-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml ./
COPY services/payment/pom.xml ./services/payment/
COPY services/payment/src/main ./services/payment/src/main
RUN mvn -B -pl services/payment -am -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /build/services/payment/target/payment-service.jar /app/payment-service.jar
EXPOSE 3000
USER 10001:10001
ENTRYPOINT ["java", "-jar", "/app/payment-service.jar"]
