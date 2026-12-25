package vn.ptecommerce.payment.infrastructure.persistence;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import javax.sql.DataSource;
import org.postgresql.ds.PGSimpleDataSource;

final class DatabaseConnections {
    private DatabaseConnections() {}

    static DataSource create(String databaseUrl) {
        PGSimpleDataSource source = new PGSimpleDataSource();
        if (databaseUrl.startsWith("jdbc:postgresql:")) {
            source.setUrl(databaseUrl);
        } else {
            URI uri = URI.create(databaseUrl);
            boolean postgresScheme = "postgres".equals(uri.getScheme()) || "postgresql".equals(uri.getScheme());
            if (!postgresScheme || uri.getHost() == null) {
                throw new IllegalArgumentException("DATABASE_URL must be a PostgreSQL URL");
            }

            String authority = uri.getRawAuthority();
            authority = authority.substring(authority.lastIndexOf('@') + 1);
            String jdbcUrl = "jdbc:postgresql://" + authority + uri.getRawPath();
            if (uri.getRawQuery() != null) {
                jdbcUrl = jdbcUrl + "?" + uri.getRawQuery();
            }
            source.setUrl(jdbcUrl);

            if (uri.getRawUserInfo() != null) {
                String[] credentials = uri.getRawUserInfo().split(":", 2);
                source.setUser(decode(credentials[0]));
                if (credentials.length == 2) {
                    source.setPassword(decode(credentials[1]));
                }
            }
        }

        source.setConnectTimeout(3);
        source.setSocketTimeout(10);
        return source;
    }

    private static String decode(String value) {
        return URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8);
    }
}
