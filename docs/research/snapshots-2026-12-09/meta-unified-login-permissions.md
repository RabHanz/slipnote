Fetched 2026-12-09 (GMT+5) from https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions
First-party snapshot, text only.

# Permissions for the Instagram API with Unified Login


The Instagram API with Unified Login uses [Facebook Login for Business](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business) permissions. These are the `instagram_*` permissions, the same ones the Instagram API with Facebook Login uses, plus any other Facebook Login for Business permissions your integration needs.

## Common permissions

Most integrations need some of the following permissions. This list isn't exhaustive. Other permissions that Facebook Login for Business supports can also be added to your configuration. See [Facebook Login for Business](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#supported-permissions) for the full list.

| Permission | What it allows |
|---|---|
| [`ads_management`](https://developers.facebook.com/docs/permissions#ads_management) | Create and manage ads in your client's ad accounts |
| [`ads_read`](https://developers.facebook.com/docs/permissions#ads_read) | Read ad account data and ad insights |
| [`business_management`](https://developers.facebook.com/docs/permissions#business_management) | Manage your client's business portfolio assets. Required to use the [Business Integration System User Access Token Management API](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#bisu-token-api). |
| [`instagram_basic`](https://developers.facebook.com/docs/permissions#instagram_basic) | Read the Instagram account's profile and media |
| [`instagram_content_publish`](https://developers.facebook.com/docs/permissions#instagram_content_publish) | Publish posts, reels, stories, and carousels |
| [`instagram_manage_comments`](https://developers.facebook.com/docs/permissions#instagram_manage_comments) | Read, reply to, hide, and delete comments, and get mentions |
| [`instagram_manage_events`](https://developers.facebook.com/docs/permissions#instagram_manage_events) | Create and manage Instagram events |
| [`instagram_manage_insights`](https://developers.facebook.com/docs/permissions#instagram_manage_insights) | Read account and media insights |
| [`instagram_manage_messages`](https://developers.facebook.com/docs/permissions#instagram_manage_messages) | Send and receive Instagram messages |
| [`instagram_shopping_tag_products`](https://developers.facebook.com/docs/permissions#instagram_shopping_tag_products) | Tag products in Instagram media |

A default configuration made with **Create new configuration** includes `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`, `instagram_content_publish`, `ads_management`, and `ads_read`. See [Get started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started#configuration). For the permission each endpoint needs, see the reference page for that endpoint.

## If you use the Instagram API with Instagram Login

Request the matching `instagram_*` permission for each `instagram_business_*` permission your app uses today:

| You use today | Request for the Instagram API with Unified Login |
|---|---|
| `instagram_business_basic` | `instagram_basic` |
| `instagram_business_content_publish` | `instagram_content_publish` |
| `instagram_business_manage_comments` | `instagram_manage_comments` |
| `instagram_business_manage_insights` | `instagram_manage_insights` |
| `instagram_business_manage_messages` | `instagram_manage_messages` |

## Access levels and App Review

When you save your configuration, your app gets Standard Access to its permissions. Standard Access lets you test with people who have a role on your app.

To connect clients who don't have a role on your app, your app needs [Advanced Access](https://developers.facebook.com/documentation/instagram-platform/app-review) to each permission, granted through App Review, and your app must be in [Live mode](https://developers.facebook.com/documentation/development/build-and-test/app-modes#live-mode). If your app already has Advanced Access to these permissions, for example from the Instagram API with Facebook Login, you don't need to request it again.

## Feature support {#feature-support}

The Instagram API with Unified Login supports comment moderation, content publishing, hashtag search, insights, mentions, messaging, product tagging, and partnership ads. See [Which API setup is right for my app?](https://developers.facebook.com/documentation/instagram-platform/overview#which-api-is-right-for-my-app) to compare it with the other Instagram API setups.

## Related topics

- [Get started with the Instagram API with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)
- [Authentication and access tokens](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication)
- [Instagram webhook fields and permissions](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields)
- [Migrate to the Instagram API with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/migration)
- [Instagram Platform changelog](https://developers.facebook.com/documentation/instagram-platform/changelog)
