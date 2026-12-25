package vn.ptecommerce.payment.api;

import jakarta.servlet.ServletException;
import java.io.IOException;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ValveBase;
import org.apache.coyote.ActionCode;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Configuration;

/** Demo only. Abort the socket after commit so Gateway sees an actual transport failure. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "payment.enable-faults", havingValue = "1")
class LostResponseConfiguration implements WebServerFactoryCustomizer<TomcatServletWebServerFactory> {
    static final String DROP = LostResponseConfiguration.class.getName() + ".drop";

    @Override
    public void customize(TomcatServletWebServerFactory factory) {
        factory.addContextValves(new ValveBase(true) {
            @Override
            public void invoke(Request request, Response response) throws IOException, ServletException {
                request.setAttribute(DROP, (Runnable) () ->
                        response.getCoyoteResponse().action(ActionCode.CLOSE_NOW, null));
                getNext().invoke(request, response);
            }
        });
    }
}
