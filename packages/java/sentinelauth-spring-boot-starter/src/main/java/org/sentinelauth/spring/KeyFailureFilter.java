package org.sentinelauth.spring;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.sentinelauth.SentinelAuthConfigException;
import org.sentinelauth.SentinelAuthException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.security.autoconfigure.web.servlet.SecurityFilterProperties;
import org.springframework.core.Ordered;
import org.springframework.security.authentication.AuthenticationServiceException;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Answers 500 when a token couldn't be checked. Without this, the server would show its
 * error page, which needs a valid token too: a 401, and apps would sign people out.
 */
final class KeyFailureFilter extends OncePerRequestFilter implements Ordered {

    private static final Logger LOG = LoggerFactory.getLogger(KeyFailureFilter.class);

    /** Around Spring Security. */
    @Override
    public int getOrder() {
        return SecurityFilterProperties.DEFAULT_FILTER_ORDER - 1;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        try {
            chain.doFilter(request, response);
        } catch (AuthenticationServiceException error) {
            if (response.isCommitted() || !isOurs(error)) {
                throw error;
            }
            LOG.error("An access token couldn't be checked", error);
            response.setStatus(HttpServletResponse.SC_INTERNAL_SERVER_ERROR);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\":\"Internal server error\"}");
        }
    }

    private static boolean isOurs(AuthenticationServiceException error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof SentinelAuthException || cause instanceof SentinelAuthConfigException) {
                return true;
            }
        }
        return false;
    }
}
