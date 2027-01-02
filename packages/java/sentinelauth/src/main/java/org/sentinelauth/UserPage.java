package org.sentinelauth;

import java.util.List;

/**
 * One page of users, newest first.
 *
 * @param nextCursor for the next page; null on the last
 */
public record UserPage(List<User> users, String nextCursor) { }
