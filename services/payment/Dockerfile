# Build từ thư mục gốc repo: docker build services/payment
FROM maven:3.9.16-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml ./
COPY src/main ./src/main
RUN mvn -B -ntp -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /build/target/payment-service.jar /app/payment-service.jar
EXPOSE 3000
USER 10001:10001
ENTRYPOINT ["java", "-jar", "/app/payment-service.jar"]
